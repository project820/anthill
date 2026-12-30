import AVFoundation
import Foundation
import Speech

// On-device speech to text. A separate process listens in each capture's locale.
// check and reservations only read. Explicit install may reserve and download; explicit release only releases a reservation.
// listen accepts PCM on stdin (base64, 16 kHz, mono, signed 16-bit).

struct Word: Encodable { let text: String; let from: Int; let to: Int }
struct Heard: Encodable { let text: String; let words: [Word] }
struct State: Encodable { var ready: Bool; var code: String? = nil; var acquired: String? = nil }
struct Reservations: Encodable { let blocked: Bool; let reserved: [String]; let available: [String] }
struct Failure: Error {}

func say<T: Encodable>(_ value: T) throws { FileHandle.standardOutput.write(try JSONEncoder().encode(value) + Data("\n".utf8)) }

@main struct Helper {
  static let regions = Set(["ko-KR", "en-US", "ja-JP", "zh-CN", "zh-TW", "zh-HK", "es-ES", "fr-FR"])

  static func sameRegion(_ a: Locale, _ b: Locale) -> Bool {
    a.language.languageCode == b.language.languageCode && a.region == b.region
  }

  static func transcriber(_ locale: Locale) -> SpeechTranscriber {
    SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [], attributeOptions: [.audioTimeRange])
  }

  static func state(_ locale: Locale, _ module: SpeechTranscriber) async -> State {
    // A newly built helper can report "supported" for assets that the system already has.
    let assets = await AssetInventory.status(forModules: [module])
    if assets == .unsupported { return State(ready: false, code: "device") }
    let installed = await SpeechTranscriber.installedLocales.contains { sameRegion($0, locale) }
    if assets == .installed || installed { return State(ready: true) }
    return State(ready: false, code: assets == .downloading ? "installing" : "model")
  }

  static func reservationFull(_ locale: Locale) async -> Bool {
    let reserved = await AssetInventory.reservedLocales
    return reservationFull(locale, reserved)
  }

  static func reservationFull(_ locale: Locale, _ reserved: [Locale]) -> Bool {
    return reserved.count >= AssetInventory.maximumReservedLocales && !reserved.contains { sameRegion($0, locale) }
  }

  static func install(_ locale: Locale, _ module: SpeechTranscriber) async -> State {
    let before = await state(locale, module)
    guard before.code == "model" else { return before }
    var acquired: String?
    do {
      let existing = await AssetInventory.reservedLocales
      if !existing.contains(where: { sameRegion($0, locale) }) {
        let current = await state(locale, module)
        guard current.code == "model" else { return current }
        // reserve returns false when the reservation already exists, including a race after the read above.
        if try await AssetInventory.reserve(locale: locale) {
          let added = await AssetInventory.reservedLocales.filter { sameRegion($0, locale) }
          if added.count == 1 { acquired = added[0].identifier(.bcp47) }
        }
      }
      if let request = try await AssetInventory.assetInstallationRequest(supporting: [module]) {
        try await request.downloadAndInstall()
      }
      var after = await state(locale, module)
      if after.code == "model" { after.code = "install" }
      after.acquired = acquired
      return after
    } catch {
      var after = await state(locale, module)
      if after.code == "model" {
        after.code = await reservationFull(locale) ? "reservation" : "install"
      }
      after.acquired = acquired
      return after
    }
  }

  static func available(_ locale: Locale, _ reserved: [Locale], _ candidates: Set<String>) async -> [String] {
    var tags: [String] = []
    for item in reserved {
      let tag = item.identifier(.bcp47)
      guard candidates.contains(tag), !sameRegion(item, locale),
        regions.contains(where: { sameRegion(Locale(identifier: $0), item) }) else { continue }
      let status = await AssetInventory.status(forModules: [transcriber(item)])
      if status == .supported || status == .installed { tags.append(tag) }
    }
    return tags
  }

  static func reservations(_ locale: Locale, _ module: SpeechTranscriber, _ candidates: Set<String>) async -> Reservations {
    let state = await state(locale, module)
    let reserved = await AssetInventory.reservedLocales
    let blocked = state.code == "model" && reservationFull(locale, reserved)
    let tags = reserved.map { $0.identifier(.bcp47) }
    return Reservations(blocked: blocked, reserved: tags, available: blocked ? await available(locale, reserved, candidates) : [])
  }

  static func release(_ locale: Locale, _ module: SpeechTranscriber, _ selected: String) async -> Bool {
    let snapshot = await reservations(locale, module, [selected])
    guard snapshot.blocked, snapshot.available.contains(selected) else { return false }
    guard await state(locale, module).code == "model" else { return false }
    let latest = await AssetInventory.reservedLocales
    guard reservationFull(locale, latest), let chosen = latest.first(where: { $0.identifier(.bcp47) == selected }) else { return false }
    guard await available(locale, [chosen], [selected]).contains(selected) else { return false }
    return await AssetInventory.release(reservedLocale: chosen)
  }

  static func hear(_ pcm: Data, _ locale: Locale) async throws -> Heard {
    let module = transcriber(locale), frames = pcm.count / 2
    guard frames > 0, let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true),
      let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames)), let samples = buffer.int16ChannelData else { throw Failure() }
    buffer.frameLength = AVAudioFrameCount(frames)
    pcm.withUnsafeBytes { UnsafeMutableRawPointer(samples[0]).copyMemory(from: $0.baseAddress!, byteCount: frames * 2) }

    let analyzer = SpeechAnalyzer(modules: [module], options: .init(priority: .userInitiated, modelRetention: .processLifetime))
    let reading = Task {
      var text = "", words: [Word] = []
      for try await result in module.results {
        text += String(result.text.characters)
        for run in result.text.runs {
          let word = String(result.text[run.range].characters).trimmingCharacters(in: .whitespacesAndNewlines)
          guard !word.isEmpty, let range = run.audioTimeRange else { continue }
          words.append(Word(text: word, from: Int(range.start.seconds * 1000), to: Int(range.end.seconds * 1000)))
        }
      }
      return Heard(text: text.trimmingCharacters(in: .whitespacesAndNewlines), words: words)
    }
    let (inputs, input) = AsyncStream.makeStream(of: AnalyzerInput.self)
    input.yield(AnalyzerInput(buffer: buffer))
    input.finish()
    if let end = try await analyzer.analyzeSequence(inputs) { try await analyzer.finalizeAndFinish(through: end) } else { await analyzer.cancelAndFinishNow() }
    return try await reading.value
  }

  static func main() async {
    do {
      let args = CommandLine.arguments.dropFirst()
      guard let action = args.first, args.count <= regions.count + 2 else { throw Failure() }
      let tag = args.dropFirst().first ?? "ko-KR"
      guard regions.contains(tag) else { throw Failure() }
      let wanted = Locale(identifier: tag)
      guard SpeechTranscriber.isAvailable,
        let locale = await SpeechTranscriber.supportedLocales.first(where: { sameRegion($0, wanted) }) else {
        guard action == "check" || action == "install" else { throw Failure() }
        return try say(State(ready: false, code: "device"))
      }
      let module = transcriber(locale)
      switch action {
      case "check" where args.count <= 2: try say(await state(locale, module))
      case "install" where args.count == 2: try say(await install(locale, module))
      case "reservations" where args.count >= 2: try say(await reservations(locale, module, Set(args.dropFirst(2))))
      case "release" where args.count == 3:
        guard let selected = args.last else { throw Failure() }
        try say(await release(locale, module, selected))
      case "listen":
        guard args.count <= 2, await state(locale, module).ready else { throw Failure() }
        // The first time takes longer, so it is spent before anybody speaks.
        _ = try await hear(Data(count: 16000), locale)
        while let line = readLine() {
          guard let pcm = Data(base64Encoded: line) else { throw Failure() }
          try say(await hear(pcm, locale))
        }
      default: throw Failure()
      }
    } catch { exit(1) }
  }
}

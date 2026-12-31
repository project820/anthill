import CryptoKit
import Foundation
import LocalAuthentication

extension Data {
  var url64: String {
    base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
  }

  init?(url64: String) {
    let value = url64.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    self.init(base64Encoded: value + String(repeating: "=", count: (4 - value.count % 4) % 4))
  }
}

struct Ask: Decodable { let key: String; let text: String; let reason: String; let seconds: Double }

func say(_ value: [String: String]) -> Never {
  FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: value))
  exit(0)
}

@main struct Touch {
  static func main() {
    guard let line = readLine() else { exit(2) }
    switch CommandLine.arguments.dropFirst().first {
    case "create": create()
    case "sign": sign(line)
    default: exit(2)
    }
  }

  static func create() {
    guard SecureEnclave.isAvailable else { say(["code": "enclave"]) }
    guard LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil),
      let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage, .userPresence], nil),
      let key = try? SecureEnclave.P256.Signing.PrivateKey(accessControl: access)
    else { say(["code": "failed"]) }
    say(["key": key.dataRepresentation.url64, "public": key.publicKey.derRepresentation.url64])
  }

  static func sign(_ line: String) {
    guard let ask = try? JSONDecoder().decode(Ask.self, from: Data(line.utf8)),
      let kept = Data(url64: ask.key)
    else { exit(2) }
    let context = LAContext()
    context.localizedReason = ask.reason
    signal(SIGTERM, SIG_IGN)
    let term = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .global())
    term.setEventHandler { context.invalidate(); say(["code": "cancelled"]) }
    term.resume()
    // A single line is the request. EOF means the server went away.
    DispatchQueue.global().async { _ = readLine(); context.invalidate(); say(["code": "cancelled"]) }
    DispatchQueue.global().asyncAfter(deadline: .now() + ask.seconds) { context.invalidate(); say(["code": "timeout"]) }
    withExtendedLifetime(term) {
      do {
        let key = try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: kept, authenticationContext: context)
        say(["signature": try key.signature(for: Data(ask.text.utf8)).derRepresentation.url64])
      } catch {
        let said = error as NSError
        say(["code": said.domain == LAErrorDomain && [-2, -4, -9].contains(said.code) || said.code == Int(errSecUserCanceled) ? "cancelled" : "failed"])
      }
    }
  }
}

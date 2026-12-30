import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { extname, isAbsolute, join, sep } from 'node:path';
import { tr, type AppLocale } from '@aflow/core';
import { requestLocale } from './language.ts';
import { runProcess } from './process.ts';
import type { VoiceText } from './submarine-speech.ts';
import type { VoiceEngine, VoiceReader } from './submarine-voice.ts';

/*
 * Which Northpole model writes the final words. Northpole hands one over by replacing <delivery>/<size>/current.json;
 * that file names weights and says nothing about what to run. A model is used once its files match their hashes and it
 * has written down made-up speech correctly. Until then, and whenever it fails, the last good one or Apple does it.
 * Nothing that was said is kept or logged.
 */
const SIZES = ['nano', 'medium'] as const;
export type ModelSize = typeof SIZES[number];
export interface ModelName { model: ModelSize; version: number; name: string }
/** What a runner is given. Every path was checked here. */
export interface RunnerModel { id: string; backend: 'torch'; python: string; paths: string[]; base: string; weights: string; runtime: { torch: string; transformers: string } }
export interface ModelReader extends VoiceReader { hear(pcm: Buffer, signal?: AbortSignal): Promise<VoiceText> }
export interface RunningModel extends VoiceEngine { open(): ModelReader; dispose(): void }
export interface Sample { text: string; pcm: Buffer }
export type FinalText = VoiceText & { model: ModelName };
export interface Finals {
  /** The words of a whole utterance, or undefined where Apple's have to do. Never throws. */
  final(pcm: Buffer, signal?: AbortSignal): Promise<FinalText | undefined>;
  close(): void;
}

export interface RegistrySettings {
  /** The folder with <size>/current.json. */ delivery: string;
  /** Weights are only read from under here. */ root: string;
  python: string; /** Where its libraries are. */ paths: string[];
  /** The first one that works is used. */ sizes: ModelSize[];
  /** The hash of the weights of the one candidate a person chose. Any other candidate is left alone. */ trial?: string;
}
export interface RegistryOptions extends RegistrySettings {
  /** Where the last good models are remembered. */ dir: string;
  start(model: RunnerModel): RunningModel;
  samples?: () => Promise<Sample[]>;
  finalMs?: number; loadMs?: number; idleMs?: number; pollMs?: number;
}

/** Undefined unless a delivery folder is named. Settings that are only half there are an error at the start. */
export function northpoleSettings(env: NodeJS.ProcessEnv): RegistrySettings | undefined {
  if (!env.AFLOW_NORTHPOLE_DELIVERY) return undefined;
  const path = (name: string) => {
    const value = env['AFLOW_NORTHPOLE_' + name] ?? '';
    if (!isAbsolute(value)) throw new Error(tr(requestLocale(), '{0}에는 절대 경로가 필요합니다.', 'AFLOW_NORTHPOLE_' + name));
    return value;
  };
  const paths = (env.AFLOW_NORTHPOLE_PYTHONPATH ?? '').split(':').filter(Boolean);
  if (!paths.every(isAbsolute)) throw new Error(tr(requestLocale(), '{0}에는 절대 경로가 필요합니다.', 'AFLOW_NORTHPOLE_PYTHONPATH'));
  const sizes = (env.AFLOW_NORTHPOLE_MODEL || 'nano').split(',').map((size) => size.trim()) as ModelSize[];
  if (!sizes.every((size) => SIZES.includes(size))) throw new Error(tr(requestLocale(), 'AFLOW_NORTHPOLE_MODEL에는 nano와 medium만 쓸 수 있습니다.'));
  const trial = env.AFLOW_NORTHPOLE_TRIAL || undefined;
  if (trial && !HASH.test(trial)) throw new Error(tr(requestLocale(), 'AFLOW_NORTHPOLE_TRIAL에는 가중치의 sha256이 필요합니다.'));
  return { delivery: path('DELIVERY'), root: path('ROOT'), python: path('PYTHON'), paths, sizes, trial };
}

const HASH = /^[0-9a-f]{64}$/;
/** What the runner can do. A size or format that is not here is not supported, whatever the delivery says. */
const RUNS: Partial<Record<ModelSize, { format: string; torch: string; transformers: string }>> = {
  nano: { format: 'safetensors-overlay-fp32', torch: '2.11.0', transformers: '5.27.1' },
};
/** An utterance is cut at 25 s. */
const LEAST_SECONDS = 26, MOST_MANIFEST = 256 * 1024, MOST_ERROR = 0.2, TRIES = 2;
/** One utterance may be beyond the model. Two in a row and it is the model. */
const MOST_FAILURES = 2;

const REASONS = {
  missing: '전달된 모델이 없습니다.',
  broken: '모델 정보의 형식이 올바르지 않습니다.',
  unsupported: '이 앱이 아직 실행하지 못하는 모델입니다.',
  candidate: '아직 추천되지 않은 후보 모델입니다.',
  order: '모델의 버전이 쓰던 것보다 새것이 아닙니다.',
  outside: '허용한 폴더 밖의 모델입니다.',
  files: '모델 파일이 없거나 해시가 다릅니다.',
  load: '모델을 켜지 못했습니다.',
  sound: '시험할 합성 음성을 만들지 못했습니다.',
  check: '합성 음성 시험을 통과하지 못했습니다.',
  slow: '합성 음성 시험에서 너무 느렸습니다.',
  broke: '모델이 쓰는 중에 멈췄습니다.',
};
type Code = keyof typeof REASONS;
class Refusal extends Error { constructor(readonly code: Code, readonly about?: ModelName) { super(REASONS[code]); } }

interface Part { name: string; sha256: string; size: number }
interface Release extends ModelName { digest: string; raw: string; status: string; dir: string; weights: Part; baseDir: string; base: Part[]; seconds: number }
interface Loaded { release: Release; running: RunningModel; uses: number; retired: boolean; gone: boolean; /** Failures in a row. */ failures: number }
interface Result { passed: boolean; code?: Code; load_ms?: number; checks?: { error: number; ms: number }[] }

type Json = Record<string, any>;
const isObject = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
const nameOf = ({ model, version, name }: ModelName): ModelName => ({ model, version, name });

function partsOf(value: unknown): Part[] {
  if (!isObject(value)) throw new Refusal('broken');
  const parts = Object.entries(value).map(([name, file]) => ({ name, sha256: file?.sha256, size: file?.size }));
  // Weights as safetensors and settings as text: nothing here can carry a program.
  if (!parts.every(({ name, sha256, size }) => HASH.test(sha256) && Number.isSafeInteger(size) && size > 0 && ['.safetensors', '.json', '.jinja'].includes(extname(name)))) throw new Refusal('broken');
  return parts;
}

function parse(raw: string, size: ModelSize): Release {
  let said: Json;
  try { said = JSON.parse(raw); } catch { throw new Refusal('broken'); }
  if (!isObject(said)) throw new Refusal('broken');
  if (said.schema !== 1) throw new Refusal('unsupported');
  const { version, name, status, path, base, runtime, decode } = said;
  if (said.model !== size || !Number.isSafeInteger(version) || version < 1 || typeof name !== 'string' || !/^[\w.-]{1,120}$/.test(name) || !['candidate', 'recommended'].includes(status)) throw new Refusal('broken');
  const about = { model: size, version, name }, runs = RUNS[size];
  if (!runs || said.format !== runs.format || runtime?.torch !== runs.torch || runtime?.transformers !== runs.transformers || said.load?.dtype !== 'float32') throw new Refusal('unsupported', about);
  if (decode?.language !== 'ko' || decode.transcript_mode !== 'verbatim' || decode.num_beams !== 1 || decode.sample_rate !== 16000 || decode.channels !== 1 || !(decode.max_audio_s >= LEAST_SECONDS)) throw new Refusal('unsupported', about);
  const files = partsOf(said.files), rest = partsOf(base?.files);
  if (files.length !== 1 || extname(files[0].name) !== '.safetensors' || ![path, base.path].every((dir) => typeof dir === 'string' && isAbsolute(dir))) throw new Refusal('broken', about);
  if (!['config.json', 'model.safetensors', 'processor_config.json', 'tokenizer.json'].every((need) => rest.some((part) => part.name === need))) throw new Refusal('broken', about);
  return { ...about, digest: createHash('sha256').update(raw).digest('hex'), raw, status, dir: path, weights: files[0], baseDir: base.path, base: rest, seconds: decode.max_audio_s };
}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([work, new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new Error('제한 시간을 넘겼습니다.')), ms); })]).finally(() => clearTimeout(timer));
}

const letters = (text: string) => text.normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '');
/** "거기 말고 여기" heard the other way round would point at the wrong thing, however few letters differ. */
const pointing = (text: string) => (letters(text).match(/여기|거기|저기|말고/g) ?? []).join(' ');
/** How much of what was meant is wrong, 0 to 1 or more. */
function errorRate(meant: string, heard: string) {
  const a = [...letters(meant)], b = [...letters(heard)];
  let row = b.map((_, i) => i + 1);
  a.forEach((letter, i) => {
    let left = i + 1, corner = i;
    row = b.map((other, j) => { const best = Math.min(row[j] + 1, left + 1, corner + (letter === other ? 0 : 1)); corner = row[j]; return left = best; });
  });
  return (b.length ? row[b.length - 1] : a.length) / a.length;
}

/** Said by the voice of macOS, never by a person. */
async function madeUp(dir: string): Promise<Sample[]> {
  const samples: Sample[] = [];
  await mkdir(dir, { recursive: true, mode: 0o700 });
  for (const text of ['아니 거기 말고 여기', '이거 이름을 예약금 확인으로 바꿔 줘']) {
    const file = join(dir, 'check-' + randomUUID() + '.wav');
    try {
      const said = await runProcess(['/usr/bin/say', '-v', 'Yuna', '-o', file, '--data-format=LEI16@16000', text], { cwd: dir, timeoutMs: 15_000 });
      if (said.code !== 0) throw new Refusal('sound');
      const wav = await readFile(file), at = wav.indexOf('data') + 8;
      samples.push({ text, pcm: wav.subarray(at, at + Math.floor((wav.length - at) / 2) * 2) });
    } finally { await rm(file, { force: true }); }
  }
  return samples;
}

async function save(dir: string, name: string, what: unknown) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const part = join(dir, name + '-' + randomUUID());
  try { await writeFile(part, JSON.stringify(what, null, 1) + '\n', { mode: 0o600 }); await rename(part, join(dir, name)); }
  finally { await rm(part, { force: true }); }
}

export class NorthpoleRegistry {
  private current?: Loaded;
  private trying?: RunningModel;
  private looking?: Promise<void>;
  private sessions = 0;
  private closed = false;
  /** The last two that worked, newest first. */
  private good?: Release[];
  private offers = new Map<ModelSize, { release?: Release; refusal?: Refusal }>();
  private failed = new Map<string, { count: number; refusal: Refusal }>();
  private hashes = new Map<string, string>();
  private sounds?: Sample[];
  private finals = { count: 0, failed: 0, lastMs: undefined as number | undefined };
  private idle?: NodeJS.Timeout;
  private poll: NodeJS.Timeout;
  private set: Required<Omit<RegistryOptions, 'trial'>> & Pick<RegistryOptions, 'trial'>;

  constructor(options: RegistryOptions) {
    this.set = { finalMs: 3000, loadMs: 60_000, idleMs: 3_600_000, pollMs: 60_000, ...options, samples: options.samples ?? (() => madeUp(options.dir)) };
    this.poll = setInterval(() => { if (this.current) void this.look(); }, this.set.pollMs);
    this.poll.unref();
  }

  /** Gets a model ready, or a newer one if nobody is being listened to. */
  prepare(): Promise<void> { this.rest(); return this.look(); }

  /** For the screen: no paths and no words. */
  status(locale: AppLocale = requestLocale()) {
    const { current, looking } = this, refused = [];
    for (const [model, { release, refusal }] of this.offers) {
      const why = refusal ?? (release!.digest === current?.release.digest ? undefined : this.failed.get(release!.digest)?.refusal), about = release ?? refusal?.about;
      if (why) refused.push({ model, version: about?.version, name: about?.name, code: why.code, reason: tr(locale, REASONS[why.code]) });
    }
    return { phase: current ? 'ready' as const : looking ? 'preparing' as const : 'apple' as const, using: current && nameOf(current.release), refused, finals: { ...this.finals } };
  }

  /** For as long as one microphone is open. It keeps the model it began with. */
  open(): Finals {
    let mine: Loaded | undefined, reader: ModelReader | undefined, over = this.closed;
    if (!over) this.sessions++;
    const take = () => {
      if (mine || !this.current) return;
      mine = this.current; mine.uses++;
    };
    const leave = () => {
      if (over) return;
      over = true;
      reader?.close();
      if (mine && !--mine.uses && mine.retired) this.drop(mine);
    };
    take();
    void this.prepare();
    let ended = this.closed;
    return {
      final: async (pcm, signal) => {
        if (!over) take();
        if (over || signal?.aborted || !mine || pcm.length > mine.release.seconds * 32_000) return undefined;
        const began = performance.now(), used = mine, late = AbortSignal.timeout(this.set.finalMs);
        try {
          reader ??= used.running.open();
          const { text, words } = await within(reader.hear(pcm, signal ? AbortSignal.any([signal, late]) : late), this.set.finalMs);
          if (over || signal?.aborted) return undefined;
          used.failures = 0;
          this.finals.count++; this.finals.lastMs = Math.round(performance.now() - began);
          return { text, words, model: nameOf(used.release) };
        } catch {
          if (over || signal?.aborted) return undefined;
          this.finals.failed++;
          if (++used.failures >= MOST_FAILURES) { leave(); this.broke(used); }
          return undefined;
        }
      },
      close: () => {
        if (ended) return;
        ended = true;
        leave();
        this.sessions--;
        void this.prepare();
      },
    };
  }

  close() {
    this.closed = true;
    clearInterval(this.poll); clearTimeout(this.idle);
    this.trying?.dispose();
    if (this.current) this.drop(this.current);
    this.current = undefined;
  }

  private look(): Promise<void> {
    return this.looking ??= this.choose().catch(() => {}).finally(() => { this.looking = undefined; });
  }

  private async choose() {
    if (this.closed || this.sessions && this.current) return;
    this.good ??= await this.remembered();
    const good = this.good.filter((release) => this.allowed(release)), held = this.current?.release ?? good[0], order: Release[] = [];
    for (const size of this.set.sizes) {
      try {
        const release = await this.offered(size, held);
        this.offers.set(size, { release });
        order.push(release);
      } catch (error) { this.offers.set(size, { refusal: error instanceof Refusal ? error : new Refusal('broken') }); }
      // What comes after it in the list is no better than the one in use.
      if (held && size === held.model) order.push(held);
    }
    for (const release of [...order, ...good]) {
      if (this.closed || release.digest === this.current?.release.digest) return;
      if (!this.blocked(release) && await this.load(release)) return;
    }
  }

  private async offered(size: ModelSize, held?: Release) {
    const file = join(this.set.delivery, size, 'current.json');
    let raw: string;
    try {
      if ((await stat(file)).size > MOST_MANIFEST) throw new Refusal('broken');
      raw = await readFile(file, 'utf8');
    } catch (error) { throw error instanceof Refusal ? error : new Refusal('missing'); }
    const release = parse(raw, size);
    if (!this.allowed(release)) throw new Refusal('candidate', release);
    if (held?.model === size && held.digest !== release.digest && release.version <= held.version) throw new Refusal('order', release);
    return release;
  }

  private allowed(release: Release) { return release.status === 'recommended' || release.weights.sha256 === this.set.trial; }
  /** A runner that did not start or stopped gets a second chance. The same files do not turn out better a second time. */
  private blocked({ digest }: Release) {
    const failed = this.failed.get(digest);
    return !!failed && (failed.count >= TRIES || !['load', 'broke', 'slow', 'sound'].includes(failed.refusal.code));
  }
  private fail(release: Release, code: Code) {
    this.failed.set(release.digest, { count: (this.failed.get(release.digest)?.count ?? 0) + 1, refusal: new Refusal(code) });
  }

  private async load(release: Release): Promise<boolean> {
    const result: Result = { passed: false };
    let running: RunningModel | undefined;
    try {
      const { weights, base, seen } = await this.verify(release), { python, paths, loadMs } = this.set, runs = RUNS[release.model]!;
      if (this.closed) return false;
      const began = performance.now();
      try {
        this.trying = running = this.set.start({ id: release.name, backend: 'torch', python, paths, base, weights, runtime: { torch: runs.torch, transformers: runs.transformers } });
        if (!(await within(running.state(), loadMs)).ready) throw new Refusal('load');
      } catch { throw new Refusal('load'); }
      result.load_ms = Math.round(performance.now() - began);
      await this.check(running, result);
      // Read while it was loading, so they must still be the files that were hashed.
      if (await this.seen(release) !== seen) throw new Refusal('files');
      if (this.closed) return false;
      result.passed = true;
      const before = this.current;
      this.current = { release, running, uses: 0, retired: false, gone: false, failures: 0 };
      running = undefined;
      if (before) { before.retired = true; if (!before.uses) this.drop(before); }
      this.good = [release, ...this.good!.filter((one) => one.digest !== release.digest)].slice(0, 2);
      await save(this.set.dir, 'northpole-good.json', this.good.map(({ model, raw }) => ({ model, raw }))).catch(() => {});
      return true;
    } catch (error) {
      if (this.closed) return false;
      result.code = error instanceof Refusal ? error.code : 'load';
      this.fail(release, result.code);
      return false;
    } finally {
      this.trying = undefined;
      running?.dispose();
      const { model, version, name, weights } = release;
      if (!this.closed || result.passed) await save(join(this.set.dir, 'northpole-feedback'), model + '-' + version + '-' + release.digest.slice(0, 8) + '.json',
        { schema: 1, model, version, name, sha256: weights.sha256, sound: 'synthetic', ...result, tested_at: new Date().toISOString() }).catch(() => {});
    }
  }

  private async check(running: RunningModel, result: Result) {
    let samples: Sample[];
    try { samples = this.sounds ??= await this.set.samples(); } catch { throw new Refusal('sound'); }
    const reader = running.open(), hear = async (pcm: Buffer) => {
      const began = performance.now();
      try { return { text: (await within(reader.hear(pcm), this.set.finalMs)).text, ms: Math.round(performance.now() - began) }; }
      catch { throw new Refusal('check'); }
    };
    try {
      if (letters((await hear(Buffer.alloc(32_000))).text)) throw new Refusal('check');
      result.checks = [];
      let wrong = false;
      for (const { text, pcm } of samples) {
        const heard = await hear(pcm), error = Math.round(errorRate(text, heard.text) * 1000) / 1000;
        result.checks.push({ error, ms: heard.ms });
        wrong ||= error > MOST_ERROR || pointing(text) !== pointing(heard.text);
      }
      if (wrong) throw new Refusal('check');
      if (result.checks.some(({ ms }) => ms > this.set.finalMs / 4)) throw new Refusal('slow');
    } finally { reader.close(); }
  }

  /** The real paths, all under the allowed folder. */
  private async paths(release: Release) {
    const root = await realpath(this.set.root).catch(() => { throw new Refusal('outside'); });
    const real = async (...at: string[]) => {
      const path = await realpath(join(...at)).catch(() => { throw new Refusal('files'); });
      if (!path.startsWith(root + sep)) throw new Refusal('outside');
      return path;
    };
    const all: { path: string; part: Part }[] = [];
    for (const [dir, part] of [[release.dir, release.weights], ...release.base.map((part) => [release.baseDir, part])] as [string, Part][]) {
      if (isAbsolute(part.name) || part.name.split(/[\\/]/).includes('..')) throw new Refusal('outside');
      all.push({ path: await real(dir, part.name), part });
    }
    return { all, base: await real(release.baseDir) };
  }

  private async seen(release: Release) {
    const { all } = await this.paths(release);
    return JSON.stringify(await Promise.all(all.map(async ({ path }) => { const { ino, size, mtimeMs, ctimeMs } = await stat(path); return [path, ino, size, mtimeMs, ctimeMs]; })));
  }

  private async verify(release: Release) {
    const seen = await this.seen(release), { all, base } = await this.paths(release);
    for (const { path, part } of all) {
      const { ino, size, mtimeMs, ctimeMs } = await stat(path), key = [path, ino, size, mtimeMs, ctimeMs].join(':');
      if (size !== part.size) throw new Refusal('files');
      let hash = this.hashes.get(key);
      if (!hash) {
        const sum = createHash('sha256');
        for await (const piece of createReadStream(path, { highWaterMark: 4 * 1024 * 1024 })) { if (this.closed) throw new Refusal('load'); sum.update(piece); }
        this.hashes.set(key, hash = sum.digest('hex'));
      }
      if (hash !== part.sha256) throw new Refusal('files');
    }
    return { weights: all[0].path, base, seen };
  }

  private async remembered(): Promise<Release[]> {
    try {
      const kept = JSON.parse(await readFile(join(this.set.dir, 'northpole-good.json'), 'utf8')) as { model: ModelSize; raw: string }[];
      return kept.filter(({ model }) => this.set.sizes.includes(model)).flatMap(({ model, raw }) => { try { return [parse(raw, model)]; } catch { return []; } });
    } catch { return []; }
  }

  private broke(loaded: Loaded) {
    this.fail(loaded.release, 'broke');
    this.drop(loaded);
    if (this.current === loaded) this.current = undefined;
    void this.look();
  }

  private drop(loaded: Loaded) {
    if (loaded.gone) return;
    loaded.gone = true;
    loaded.running.dispose();
  }

  /** A model takes some gigabytes, so it does not stay for a person who left. */
  private rest() {
    clearTimeout(this.idle);
    if (this.closed) return;
    this.idle = setTimeout(() => {
      if (this.sessions || this.looking) return this.rest();
      if (this.current) this.drop(this.current);
      this.current = undefined;
    }, this.set.idleMs);
    this.idle.unref();
  }
}

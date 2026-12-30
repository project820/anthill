import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { ApiError } from './errors.ts';
import { childEnvironment } from './process.ts';
import { SAMPLE_RATE, type VoiceText } from './submarine-speech.ts';
import type { VoiceEngine, VoiceReader, VoiceState } from './submarine-voice.ts';

/*
 * A Northpole model as a recogniser for Submarine. submarine-northpole.py hears with it in a process of its own that is
 * started once and kept, for loading takes seconds and hearing a tenth of one. Which model, and where on this Mac it is,
 * comes from the caller: neither a path nor a model is part of this repository.
 */
export interface NorthpoleModel {
  id: string;
  /** torch: weights is a safetensors file laid over base. coreml: weights is a folder with the three compiled parts. */
  backend: 'torch' | 'coreml';
  python: string;
  /** Folders that this Python looks in first for its libraries. */
  paths?: string[];
  /** Folder with the tokenizer, the sound settings and the published weights. */
  base: string;
  weights: string;
  /** Versions that the model was checked with. Others are refused. */
  runtime?: { torch: string; transformers: string };
}
export interface NorthpoleReader extends VoiceReader {
  /** signal: what has not been heard by then is dropped. */
  hear(pcm: Buffer, signal?: AbortSignal): Promise<VoiceText>;
}
export interface NorthpoleEngine extends VoiceEngine {
  readonly model: NorthpoleModel;
  /** Loads the model the first time, and again if its process has ended. Ready means loaded and warmed up. */
  state(): Promise<VoiceState>;
  /** Takes no time. A reader stays with the process it was opened on: once that has ended it hears nothing more. */
  open(): NorthpoleReader;
  dispose(): void;
}

/** Of less than 0.2 s the model makes up words. More than 35 s it does not take at once. */
const SHORTEST = SAMPLE_RATE * 2 / 5, LONGEST = 35 * SAMPLE_RATE * 2, LOAD_MS = 120_000, HEAR_MS = 10_000;
const REASONS = {
  system: 'Northpole 음성 인식은 macOS에서만 됩니다.',
  tools: 'Northpole 음성 인식을 실행할 프로그램이 이 Mac에 없습니다.',
  device: '이 Mac의 GPU로 Northpole 음성 인식을 실행할 수 없습니다.',
  model: 'Northpole 음성 모델이 없거나 맞지 않습니다.',
  failed: 'Northpole 음성 인식을 준비하지 못했습니다.',
};
const no = (code: keyof typeof REASONS): VoiceState => ({ ready: false, code, reason: REASONS[code] });
const failed = () => new ApiError(502, '말을 글로 옮기지 못했습니다.');
const over = () => new ApiError(409, '음성 듣기가 끝났습니다.');
const worker = fileURLToPath(new URL('./submarine-northpole.py', import.meta.url));

/** The system itself keeps the process off the network and from leaving files. macOS holds its GPU caches in /private/var/folders. */
export const offline = (command: string[]) => ['/usr/bin/sandbox-exec', '-p',
  '(version 1)(allow default)(deny network*)(deny file-write*)(allow file-write* (subpath "/dev") (subpath "/private/var/folders"))', ...command];

interface Piece { id: number; pcm: Buffer; settle: (result: VoiceText | Error) => void; settled: boolean }

/** One process with its model. It hears one piece at a time. */
class Runner {
  readonly state: Promise<VoiceState>;
  dead = false;
  private child: ChildProcess;
  private queue: Piece[] = [];
  private current?: Piece;
  private count = 0;
  private timer: NodeJS.Timeout;
  private ready!: (state: VoiceState) => void;
  constructor(model: NorthpoleModel, private hearMs: number, loadMs: number) {
    this.state = new Promise((resolve) => { this.ready = resolve; });
    const [command, ...args] = offline([model.python, '-I', '-B', worker]);
    this.child = spawn(command, args, { cwd: '/', stdio: ['pipe', 'pipe', 'ignore'],
      env: { ...childEnvironment(), HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', HF_HUB_DISABLE_TELEMETRY: '1', TOKENIZERS_PARALLELISM: 'false' } });
    this.timer = setTimeout(() => this.end(), loadMs);
    this.child.on('error', () => this.end()); this.child.on('close', () => this.end()); this.child.stdin!.on('error', () => this.end());
    createInterface({ input: this.child.stdout! }).on('line', (line) => {
      try { this.answer(JSON.parse(line), model); } catch { this.end(); }
    });
    const { backend, paths = [], base, weights } = model;
    this.send({ backend, paths, base, weights });
  }

  hear(pcm: Buffer, signals: AbortSignal[]): Promise<VoiceText> {
    return new Promise((done, fail) => {
      const stop = AbortSignal.any(signals), drop = () => {
        this.queue = this.queue.filter((one) => one !== piece);
        if (this.current === piece) this.send({ cancel: piece.id });
        piece.settle(over());
      };
      const piece: Piece = { id: ++this.count, pcm, settled: false, settle: (result) => {
        if (piece.settled) return;
        piece.settled = true;
        stop.removeEventListener('abort', drop);
        if (result instanceof Error) fail(result); else done(result);
      } };
      if (this.dead) return piece.settle(failed());
      if (stop.aborted) return piece.settle(over());
      stop.addEventListener('abort', drop, { once: true });
      this.queue.push(piece);
      this.next();
    });
  }

  end(state = no('failed')) {
    if (this.dead) return;
    this.dead = true;
    clearTimeout(this.timer);
    this.child.kill('SIGKILL');
    this.ready(state);
    for (const piece of [this.current, ...this.queue]) piece?.settle(failed());
    this.current = undefined; this.queue = [];
  }

  private send(message: object) { this.child.stdin!.write(JSON.stringify(message) + '\n'); }

  private next() {
    if (this.current || !this.queue.length) return;
    const { id, pcm } = this.current = this.queue.shift()!;
    this.timer = setTimeout(() => this.end(), this.hearMs);
    this.send({ id, pcm: pcm.toString('base64') });
  }

  private answer(said: { failed?: string; ready?: true; torch?: string; transformers?: string; id?: number; error?: string } & VoiceText, { runtime }: NorthpoleModel) {
    if (this.dead) return;
    if (said.failed) return this.end(no(said.failed in REASONS ? said.failed as keyof typeof REASONS : 'failed'));
    if (said.ready) {
      if (runtime && (runtime.torch !== said.torch || runtime.transformers !== said.transformers)) return this.end();
      clearTimeout(this.timer);
      return this.ready({ ready: true });
    }
    const { current } = this;
    // The answer to a piece that was dropped counts too: only then the process is free again.
    if (!current || said.id !== current.id) return this.end();
    clearTimeout(this.timer);
    this.current = undefined;
    current.settle(said.error ? failed() : { text: said.text, words: said.words });
    this.next();
  }
}

/** Always the same model. For another one, open another engine and dispose of this one. */
export function northpoleVoice(model: NorthpoleModel, { loadMs = LOAD_MS, hearMs = HEAR_MS }: { loadMs?: number; hearMs?: number } = {}): NorthpoleEngine {
  let runner: Runner | undefined, loaded: Runner | undefined, disposed = false;

  function missing(): VoiceState | undefined {
    if (process.platform !== 'darwin') return no('system');
    const there = (path: string) => isAbsolute(path) && existsSync(path);
    if (!there(model.python) || !(model.paths ?? []).every(there)) return no('tools');
    // Weights in any other format could carry code.
    if (!there(model.base) || !there(model.weights) || (model.backend === 'torch' && !model.weights.endsWith('.safetensors'))) return no('model');
  }

  return {
    model,
    async state() {
      if (disposed) return no('failed');
      if (!runner || runner.dead) {
        const wrong = missing();
        if (wrong) return wrong;
        runner = new Runner(model, hearMs, loadMs);
      }
      const mine = runner, state = await mine.state;
      if (state.ready) loaded = mine;
      return state;
    },
    open() {
      const mine = loaded, closed = new AbortController();
      return {
        async hear(pcm, signal) {
          if (closed.signal.aborted) throw over();
          if (pcm.length % 2) throw new ApiError(400, '소리의 형식이 올바르지 않습니다.');
          if (pcm.length > LONGEST) throw new ApiError(413, '한 번에 보낸 소리가 너무 깁니다.');
          if (!mine) throw failed();
          if (pcm.length < SHORTEST) return { text: '', words: [] };
          return mine.hear(pcm, signal ? [closed.signal, signal] : [closed.signal]);
        },
        close() { closed.abort(); },
      };
    },
    dispose() { disposed = true; runner?.end(); },
  };
}

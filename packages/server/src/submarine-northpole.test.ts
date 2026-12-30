import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { ApiError } from './errors.ts';
import { northpoleVoice, offline, type NorthpoleModel } from './submarine-northpole.ts';

const mac = process.platform === 'darwin' ? false : 'macOS에서만 돈다';
/** 32 bytes are one millisecond. The first sample tells the stand-in what to do. */
const sound = (ms: number, order = 0) => { const pcm = Buffer.alloc(ms * 32); if (pcm.length) pcm.writeInt16LE(order, 0); return pcm; };
const SLOW = 1, BROKEN = 2, DIES = 3, HANGS = 4;
const status = (code: number) => (error: unknown) => error instanceof ApiError && error.status === code;

/** Speaks the protocol of submarine-northpole.py without a model. What it did goes back in the text. */
const standIn = (ready: string) => `#!${process.execPath}
const lines = require('node:readline').createInterface({ input: process.stdin });
const say = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
let setup, heard = 0, cancelled = [];
lines.on('close', () => process.exit(0));
lines.on('line', (line) => {
  const message = JSON.parse(line);
  if (!setup) { setup = message; ${ready}; return; }
  if (message.cancel) { cancelled.push(message.cancel); say({ id: message.cancel, error: 'cancelled' }); return; }
  heard++;
  const pcm = Buffer.from(message.pcm, 'base64'), order = pcm.readInt16LE(0), text = 'pid ' + process.pid + ' heard ' + heard + ' cancelled ' + cancelled.length;
  if (order === ${SLOW} || order === ${HANGS}) return;
  if (order === ${DIES}) process.exit(1);
  if (order === ${BROKEN}) return say({ id: message.id, error: 'runaway' });
  say({ id: message.id, text, words: [{ text: 'pid', from: 0, to: pcm.length / 32 }] });
});
`;
const READY = "say({ ready: true, torch: '1', transformers: '2' })";

function rig(t: TestContext, ready = READY, over: Partial<NorthpoleModel> = {}, limits?: { loadMs?: number; hearMs?: number }) {
  const dir = mkdtempSync(join(tmpdir(), 'northpole-')), python = join(dir, 'python'), weights = join(dir, 'w.safetensors');
  writeFileSync(python, standIn(ready)); chmodSync(python, 0o755); writeFileSync(weights, 'x');
  const engine = northpoleVoice({ id: 'nano-test', backend: 'torch', python, base: dir, weights, ...over }, limits);
  t.after(() => { engine.dispose(); rmSync(dir, { recursive: true, force: true }); });
  return { engine, dir, weights, python };
}

test('프로세스 하나를 한 번 적재해 두고 여러 reader가 함께 쓴다', { skip: mac }, async (t) => {
  const { engine } = rig(t);
  assert.deepEqual(await Promise.all([engine.state(), engine.state()]), [{ ready: true }, { ready: true }]);
  const first = engine.open(), one = await first.hear(sound(500));
  assert.equal(engine.model.id, 'nano-test');
  assert.deepEqual(one.words, [{ text: 'pid', from: 0, to: 500 }]);
  first.close();
  await assert.rejects(first.hear(sound(500)), status(409));
  const two = await engine.open().hear(sound(500));
  assert.equal(two.text.split(' ')[1], one.text.split(' ')[1]);
  assert.match(two.text, /heard 2/);
});

test('한 번에 하나씩 보내고, 멈추면 기다리던 것은 보내지 않는다', { skip: mac }, async (t) => {
  const { engine } = rig(t);
  await engine.state();
  const reader = engine.open(), stop = new AbortController(), drop = new AbortController();
  const slow = reader.hear(sound(500, SLOW), stop.signal), queued = reader.hear(sound(500), drop.signal), last = reader.hear(sound(500));
  drop.abort();
  await assert.rejects(queued, status(409));
  stop.abort();
  await assert.rejects(slow, status(409));
  assert.match((await last).text, /heard 2 cancelled 1$/);
  await assert.rejects(reader.hear(sound(500), AbortSignal.abort()), status(409));
});

test('닫으면 하던 것과 기다리던 것이 모두 바로 끝나고 다음 reader는 이어서 쓴다', { skip: mac }, async (t) => {
  const { engine } = rig(t);
  await engine.state();
  const reader = engine.open(), all = [reader.hear(sound(500, SLOW)), reader.hear(sound(500))], began = performance.now();
  reader.close();
  for (const one of await Promise.allSettled(all)) assert.equal(one.status, 'rejected');
  assert.ok(performance.now() - began < 50);
  assert.match((await engine.open().hear(sound(500))).text, /heard 2 cancelled 1$/);
});

test('빈 소리, 홀수 바이트, 35초 넘는 소리는 모델에 보내지 않는다', { skip: mac }, async (t) => {
  const { engine } = rig(t);
  await engine.state();
  const reader = engine.open();
  assert.deepEqual(await reader.hear(Buffer.alloc(0)), { text: '', words: [] });
  assert.deepEqual(await reader.hear(sound(100)), { text: '', words: [] });
  await assert.rejects(reader.hear(Buffer.alloc(6401)), status(400));
  await assert.rejects(reader.hear(sound(35_001)), status(413));
  assert.match((await reader.hear(sound(35_000))).text, /heard 1 /);
});

test('한 문장이 실패해도 실행기는 남고, 실행기가 죽으면 그 reader는 끝까지 실패한다', { skip: mac }, async (t) => {
  const { engine } = rig(t);
  await engine.state();
  const reader = engine.open();
  await assert.rejects(reader.hear(sound(500, BROKEN)), status(502));
  const before = (await reader.hear(sound(500))).text.split(' ')[1];
  await assert.rejects(reader.hear(sound(500, DIES)), status(502));
  assert.deepEqual(await engine.state(), { ready: true });
  await assert.rejects(reader.hear(sound(500)), status(502));
  assert.notEqual((await engine.open().hear(sound(500))).text.split(' ')[1], before);
});

test('답이 없는 실행기는 끝낸다', { skip: mac }, async (t) => {
  const { engine } = rig(t, READY, {}, { hearMs: 200 });
  await engine.state();
  await assert.rejects(engine.open().hear(sound(500, HANGS)), status(502));
});

test('준비 전과 닫은 뒤에는 듣지 않는다', { skip: mac }, async (t) => {
  const { engine } = rig(t);
  await assert.rejects(engine.open().hear(sound(500)), status(502));
  await engine.state();
  const reader = engine.open();
  engine.dispose();
  await assert.rejects(reader.hear(sound(500)), status(502));
  assert.equal((await engine.state()).ready, false);
});

test('적재 실패, 다른 라이브러리 판, 끝나지 않는 적재, 없는 파일은 이유를 말하되 경로는 말하지 않는다', { skip: mac }, async (t) => {
  const cases = [
    [rig(t, "say({ failed: 'model' })"), 'model'], [rig(t, READY, { runtime: { torch: '1', transformers: '3' } }), 'failed'],
    [rig(t, 'process.exit(3)'), 'failed'], [rig(t, '', {}, { loadMs: 300 }), 'failed'], [rig(t, READY, { python: '/nowhere/python' }), 'tools'],
  ] as const;
  for (const [{ engine, dir }, code] of cases) {
    const state = await engine.state();
    assert.ok(!state.ready);
    assert.equal(state.code, code);
    assert.ok(!state.reason.includes(dir) && !state.reason.includes('/'));
  }
  for (const over of [{ weights: '/nowhere/w.safetensors' }, { weights: 'w.safetensors' }, { weights: process.execPath }, { base: '/nowhere' }]) {
    const state = await rig(t, READY, over).engine.state();
    assert.ok(!state.ready && state.code === 'model');
  }
  assert.deepEqual(await rig(t, READY, { runtime: { torch: '1', transformers: '2' } }).engine.state(), { ready: true });
});

test('실행기는 어디에도 연결하지 못하고 파일을 남기지 못한다', { skip: mac }, async (t) => {
  let reached = 0;
  const server = createServer((socket) => { reached++; socket.destroy(); });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const dir = mkdtempSync(join(process.cwd(), '.northpole-')), file = join(dir, 'left');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const code = `const s = require('node:net').connect(${(server.address() as AddressInfo).port}, '127.0.0.1');
    const file = (() => { try { require('node:fs').writeFileSync(${JSON.stringify(file)}, 'x'); return 'written'; } catch { return 'refused'; } })();
    s.on('error', (e) => console.log(e.code, file)); s.on('connect', () => console.log('connected', file));`;
  const [command, ...args] = offline([process.execPath, '-e', code]);
  assert.equal(execFileSync(command, args, { encoding: 'utf8' }).trim(), 'EPERM refused');
  assert.equal(reached, 0);
  assert.ok(!existsSync(file));
});

/** A settings file outside the repository: the NorthpoleModel. Only made-up voices are used. */
const settings = process.env.AFLOW_NORTHPOLE_CHECK;
test('실제 모델이 합성 음성을 듣는다', { skip: mac || !settings, timeout: 180_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'northpole-')), engine = northpoleVoice(JSON.parse(readFileSync(settings!, 'utf8')) as NorthpoleModel);
  t.after(() => { engine.dispose(); rmSync(dir, { recursive: true, force: true }); });
  const say = (text: string) => {
    const file = join(dir, 'said.wav');
    execFileSync('/usr/bin/say', ['-v', 'Yuna', '-o', file, '--file-format=WAVE', '--data-format=LEI16@16000', text]);
    const wave = readFileSync(file);
    return wave.subarray(wave.indexOf('data') + 8);
  };
  const time = async <T>(work: () => Promise<T>) => { const began = performance.now(), value = await work(); return { value, ms: Math.round(performance.now() - began) }; };
  const loaded = await time(() => engine.state());
  assert.deepEqual(loaded.value, { ready: true });
  t.diagnostic('적재와 예열 ' + loaded.ms + ' ms');
  const reader = engine.open(), said = say('아니 거기 말고 여기'), ms = said.length / 32;
  const { text, words } = await reader.hear(said);
  assert.equal(text.replace(/[.\s]/g, ''), '아니거기말고여기');
  assert.deepEqual(words.map((word) => word.text), engine.model.backend === 'torch' ? text.split(' ') : []);
  words.forEach((word, i) => assert.ok(word.from >= (words[i - 1]?.to ?? 0) && word.from < word.to && word.to <= ms, JSON.stringify(words)));
  const times: number[] = [], long = say('이거 이름을 예약금 확인으로 바꿔 줘');
  for (let at = 500; at * 32 < long.length; at += 100) times.push((await time(() => reader.hear(long.subarray(0, at * 32)))).ms);
  times.sort((a, b) => a - b);
  t.diagnostic('늘어나는 발화 ' + times.length + '회, 중앙값 ' + times[times.length >> 1] + ' ms, 최대 ' + times.at(-1) + ' ms');
  for (const seconds of [3, 6, 12, 25]) {
    const pcm = Buffer.alloc(seconds * 32000);
    for (let at = 0; at < pcm.length; at += long.length) long.copy(pcm, at);
    t.diagnostic(seconds + '초 ' + (await time(() => reader.hear(pcm))).ms + ' ms, 다시 ' + (await time(() => reader.hear(pcm))).ms + ' ms');
  }
  const noise = Buffer.alloc(3 * 32000);
  for (let i = 0; i < noise.length; i += 2) noise.writeInt16LE(Math.round((Math.random() - 0.5) * 1200), i);
  for (const quiet of [Buffer.alloc(32000), Buffer.alloc(5 * 32000), noise]) assert.deepEqual(await reader.hear(quiet), { text: '', words: [] });
  const cut = reader.hear(Buffer.concat(Array(9).fill(long)).subarray(0, 25 * 32000)), next = engine.open();
  setTimeout(() => reader.close(), 60);
  const stopped = await time(() => cut.then(() => 'heard', () => 'stopped'));
  assert.equal(stopped.value, 'stopped');
  const after = await time(() => next.hear(said));
  assert.match(after.value.text, /여기/);
  t.diagnostic('도중에 닫기 ' + stopped.ms + ' ms, 바로 뒤 첫 인식 ' + after.ms + ' ms');
});

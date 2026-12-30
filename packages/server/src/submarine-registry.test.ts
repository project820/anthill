import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { NorthpoleRegistry, northpoleSettings, type RegistryOptions, type RunnerModel } from './submarine-registry.ts';

const HERE = '아니 거기 말고 여기', NAME = '이거 이름을 예약금 확인으로 바꿔 줘';
const sha = (body: string) => createHash('sha256').update(body).digest('hex');
const pcm = Buffer.alloc(3200, 1);
type Heard = (sound: Buffer, model: RunnerModel, signal?: AbortSignal) => string | Promise<string>;

function place(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'aflow-registry-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const lab = join(root, 'lab'), base = join(lab, 'base'), weights = join(lab, 'weights'), delivery = join(root, 'deliver'), dir = join(root, 'data');
  for (const one of [base, weights, join(delivery, 'nano'), join(delivery, 'medium'), dir]) mkdirSync(one, { recursive: true });
  const parts = ['config.json', 'model.safetensors', 'processor_config.json', 'tokenizer.json'];
  for (const name of parts) writeFileSync(join(base, name), 'base ' + name);
  const listed = (name: string, body: string) => ({ [name]: { sha256: sha(body), size: body.length } });
  /** What Northpole hands over. */
  function manifest(version: number, over: Record<string, unknown> = {}) {
    const file = 'v' + version + '.safetensors', body = 'weights ' + version;
    writeFileSync(join(weights, file), body);
    return {
      schema: 1, model: 'nano', version, name: 'northpole-nano-' + version, status: 'recommended', format: 'safetensors-overlay-fp32', path: weights, files: listed(file, body),
      base: { name: 'base', path: base, files: Object.assign({}, ...parts.map((name) => listed(name, 'base ' + name))) },
      load: { dtype: 'float32' }, runtime: { python: '3.11', torch: '2.11.0', transformers: '5.27.1', device: 'mps' },
      decode: { language: 'ko', transcript_mode: 'verbatim', num_beams: 1, sample_rate: 16000, channels: 1, max_audio_s: 30, streaming: false }, ...over,
    };
  }
  function hand(what: unknown, size = 'nano') {
    const file = join(delivery, size, 'current.json');
    writeFileSync(file + '.new', typeof what === 'string' ? what : JSON.stringify(what));
    renameSync(file + '.new', file);
  }
  const started: RunnerModel[] = [], disposed: string[] = [];
  function registry(over: Partial<RegistryOptions> = {}, heard: Heard = () => '들은 말') {
    const made = new NorthpoleRegistry({
      delivery, root: lab, python: '/usr/bin/false', paths: [], sizes: ['nano'], dir,
      samples: async () => [{ text: HERE, pcm: Buffer.from('1111') }, { text: NAME, pcm: Buffer.from('2222') }],
      start(model) {
        started.push(model);
        let gone = false;
        return {
          state: async () => ({ ready: true }), dispose() { if (!gone) disposed.push(model.id); gone = true; },
          open: () => ({ close() {}, async hear(sound, signal) {
            const said = String(sound), text = said === '1111' ? HERE + '.' : said === '2222' ? NAME : sound.every((byte) => !byte) ? '' : await heard(sound, model, signal);
            return { text, words: [] };
          } }),
        };
      },
      ...over,
    });
    t.after(() => made.close());
    return made;
  }
  return { lab, base, weights, delivery, dir, manifest, hand, registry, started, disposed };
}
const refused = (registry: NorthpoleRegistry) => registry.status().refused.map((one) => one.code);

test('설정이 없으면 꺼져 있고, 반쯤 적힌 설정은 시작할 때 알린다', () => {
  assert.equal(northpoleSettings({}), undefined);
  assert.throws(() => northpoleSettings({ AFLOW_NORTHPOLE_DELIVERY: '/a' }), /AFLOW_NORTHPOLE_ROOT/);
  const full = { AFLOW_NORTHPOLE_DELIVERY: '/a', AFLOW_NORTHPOLE_ROOT: '/b', AFLOW_NORTHPOLE_PYTHON: '/c' };
  assert.deepEqual(northpoleSettings({ ...full, AFLOW_NORTHPOLE_PYTHONPATH: '/d:/e' }), { delivery: '/a', root: '/b', python: '/c', paths: ['/d', '/e'], sizes: ['nano'], trial: undefined });
  assert.deepEqual(northpoleSettings({ ...full, AFLOW_NORTHPOLE_MODEL: 'medium,nano' })?.sizes, ['medium', 'nano']);
  assert.throws(() => northpoleSettings({ ...full, AFLOW_NORTHPOLE_PYTHON: 'python3' }), /절대 경로/);
  assert.throws(() => northpoleSettings({ ...full, AFLOW_NORTHPOLE_MODEL: 'large' }), /AFLOW_NORTHPOLE_MODEL/);
  assert.throws(() => northpoleSettings({ ...full, AFLOW_NORTHPOLE_TRIAL: 'v1' }), /AFLOW_NORTHPOLE_TRIAL/);
});

test('추천 판은 해시와 합성 음성 시험을 거쳐 쓰고 실행기에는 확인한 경로만 넘긴다', async (t) => {
  const { manifest, hand, registry, started, dir } = place(t);
  hand({ ...manifest(1), command: ['rm'], runtime: { ...manifest(1).runtime, example: '/evil.py' } });
  const models = registry();
  await models.prepare();
  const { phase, using } = models.status();
  assert.deepEqual([phase, using], ['ready', { model: 'nano', version: 1, name: 'northpole-nano-1' }]);
  assert.deepEqual(Object.keys(started[0]).sort(), ['backend', 'base', 'id', 'paths', 'python', 'runtime', 'weights']);
  assert.deepEqual(started[0].runtime, { torch: '2.11.0', transformers: '5.27.1' });
  assert.equal(started[0].python, '/usr/bin/false');
  const finals = models.open();
  assert.deepEqual(await finals.final(pcm), { text: '들은 말', words: [], model: { model: 'nano', version: 1, name: 'northpole-nano-1' } });
  finals.close();
  assert.equal(await finals.final(pcm), undefined);
  // What is kept says how the test went, not what was said.
  const kept = readdirSync(join(dir, 'northpole-feedback')).map((name) => readFileSync(join(dir, 'northpole-feedback', name), 'utf8')).join();
  assert.match(kept, /"passed": true/);
  assert.doesNotMatch(kept + JSON.stringify(models.status()), /들은 말|거기|\/lab\/|safetensors/);
});

test('후보 판은 해시를 정확히 지정했을 때만 쓴다', async (t) => {
  const { manifest, hand, registry, started } = place(t);
  hand(manifest(1, { status: 'candidate' }));
  const off = registry(), wrong = registry({ trial: sha('다른 것') });
  await off.prepare(); await wrong.prepare();
  assert.deepEqual([off.status().phase, refused(off), refused(wrong), started.length], ['apple', ['candidate'], ['candidate'], 0]);
  const on = registry({ trial: sha('weights 1') });
  await on.prepare();
  assert.equal(on.status().using?.version, 1);
  hand(manifest(2, { status: 'candidate' }));
  await on.prepare();
  assert.deepEqual([on.status().using?.version, refused(on)], [1, ['candidate']]);
});

test('맞지 않는 판은 실행기를 켜지 않고 이유를 남긴다', async (t) => {
  const { manifest, hand, registry, started, weights, lab, base } = place(t);
  const outside = join(lab, '..', 'outside');
  mkdirSync(outside); writeFileSync(join(outside, 'x.safetensors'), 'x'); symlinkSync(join(outside, 'x.safetensors'), join(weights, 'link.safetensors'));
  const one = { sha256: sha('x'), size: 1 }, good = manifest(1);
  const cases: [string, unknown][] = [
    ['broken', '{'], ['broken', { ...good, version: '1' }], ['broken', { ...good, name: '../../x' }], ['broken', { ...good, files: {} }],
    ['unsupported', { ...good, schema: 2 }], ['unsupported', { ...good, format: 'hf-folder', base: null }], ['unsupported', { ...good, format: 'coreml-q8' }],
    ['unsupported', { ...good, runtime: { ...good.runtime, transformers: '5.8.0' } }], ['unsupported', { ...good, decode: { ...good.decode, sample_rate: 8000 } }],
    ['unsupported', { ...good, decode: { ...good.decode, num_beams: 4 } }],
    ['outside', { ...good, path: outside, files: { 'x.safetensors': one } }], ['outside', { ...good, files: { '../../outside/x.safetensors': one } }],
    ['outside', { ...good, files: { 'link.safetensors': one } }],
    ['files', { ...good, files: { 'none.safetensors': one } }], ['files', { ...good, files: { 'v1.safetensors': { sha256: sha('다름'), size: 9 } } }],
    ['broken', { ...good, base: { path: base, files: { ...good.base.files, 'model.bin': one } } }],
  ];
  for (const [code, what] of cases) {
    hand(what);
    const models = registry();
    await models.prepare();
    assert.deepEqual([refused(models), models.status().phase], [[code], 'apple'], JSON.stringify(what).slice(0, 200));
  }
  assert.equal(started.length, 0);
});

test('Medium은 아직 실행하지 못하므로 지원한다고 하지 않고 Nano를 쓴다', async (t) => {
  const { manifest, hand, registry, started } = place(t);
  hand(manifest(1)); hand(manifest(5, { model: 'medium' }), 'medium');
  const models = registry({ sizes: ['medium', 'nano'] });
  await models.prepare();
  assert.deepEqual([models.status().using?.model, models.status().refused[0].model, refused(models), started.length], ['nano', 'medium', ['unsupported'], 1]);
});

test('듣는 동안에는 바꾸지 않고 끝난 뒤 새 판으로 바꾼다', async (t) => {
  const { manifest, hand, registry, disposed } = place(t);
  hand(manifest(1));
  const models = registry({}, (_, model) => model.id);
  await models.prepare();
  const first = models.open();
  hand(manifest(2));
  await models.prepare();
  assert.equal((await first.final(pcm))?.text, 'northpole-nano-1');
  assert.deepEqual(disposed, []);
  first.close();
  await models.prepare();
  assert.deepEqual([models.status().using?.version, disposed], [2, ['northpole-nano-1']]);
  const second = models.open();
  assert.equal((await second.final(pcm))?.text, 'northpole-nano-2');
});

test('새 판을 시험하는 사이에 듣기가 시작되면 그 듣기는 이전 판으로 끝낸다', async (t) => {
  const { manifest, hand, registry, disposed, started } = place(t);
  hand(manifest(1));
  let go = () => {}, wait: Promise<void> | undefined;
  const samples = async () => { await wait; return [{ text: HERE, pcm: Buffer.from('1111') }]; };
  const models = registry({ samples }, (_, model) => model.id);
  await models.prepare();
  wait = new Promise((resolve) => { go = resolve; });
  hand(manifest(2));
  const changing = models.prepare(), finals = models.open();
  go(); await changing;
  assert.deepEqual([models.status().using?.version, started.length, disposed], [2, 2, []]);
  assert.equal((await finals.final(pcm))?.text, 'northpole-nano-1');
  finals.close();
  assert.deepEqual(disposed, ['northpole-nano-1']);
});

test('시험에 떨어진 판은 쓰지 않고 쓰던 판을 지키며 같은 판을 다시 읽지 않는다', async (t) => {
  const { manifest, hand, registry, started, disposed } = place(t);
  const bad: Record<string, (sound: string) => string> = {
    'northpole-nano-2': (sound) => sound === '1111' ? '아니 여기 말고 거기' : NAME, 'northpole-nano-3': () => '감사합니다', 'northpole-nano-4': (sound) => sound === '1111' ? HERE : '전혀 다른 말입니다',
  };
  hand(manifest(1));
  const models = registry({ start(model) {
    started.push(model);
    return { state: async () => ({ ready: true }), dispose() { disposed.push(model.id); }, open: () => ({ close() {}, hear: async (sound) => {
      const said = String(sound), silent = sound.every((byte) => !byte);
      return { text: bad[model.id] ? (silent && model.id !== 'northpole-nano-3' ? '' : bad[model.id](said)) : silent ? '' : said === '1111' ? HERE : NAME, words: [] };
    } }) };
  } });
  await models.prepare();
  for (const version of [2, 3, 4]) {
    hand(manifest(version));
    await models.prepare(); await models.prepare();
    assert.deepEqual([models.status().using?.version, refused(models), started.length], [1, ['check'], version]);
  }
  assert.deepEqual(disposed, ['northpole-nano-2', 'northpole-nano-3', 'northpole-nano-4']);
});

test('시험할 소리를 만들지 못한 것은 모델 탓으로 적지 않고 다시 해 본다', async (t) => {
  const { manifest, hand, registry } = place(t);
  hand(manifest(1));
  let there = false;
  const models = registry({ samples: async () => { if (!there) throw new Error('목소리 없음'); return [{ text: HERE, pcm: Buffer.from('1111') }]; } });
  await models.prepare();
  assert.deepEqual([models.status().phase, refused(models)], ['apple', ['sound']]);
  there = true;
  await models.prepare();
  assert.deepEqual([models.status().phase, refused(models)], ['ready', []]);
});

test('이 Mac의 합성 음성을 아직 없는 폴더에서도 만들고 파일을 남기지 않는다', { skip: !/^Yuna .*ko_KR/m.test(spawnSync('/usr/bin/say', ['-v', '?'], { encoding: 'utf8' }).stdout ?? '') }, async (t) => {
  const { manifest, hand, registry, dir } = place(t), fresh = join(dir, 'new'), heard: number[] = [];
  hand(manifest(1));
  const models = registry({ dir: fresh, samples: undefined, start: () => ({ state: async () => ({ ready: true }), dispose() {}, open: () => ({ close() {}, async hear(sound) {
    if (sound.every((byte) => !byte)) return { text: '', words: [] };
    heard.push(sound.length);
    return { text: heard.length === 1 ? HERE : NAME, words: [] };
  } }) }) });
  await models.prepare();
  assert.equal(models.status().phase, 'ready');
  assert.ok(heard.length === 2 && heard.every((size) => size > 16_000), String(heard));
  assert.deepEqual(readdirSync(fresh).sort(), ['northpole-feedback', 'northpole-good.json']);
});

test('버전이 낮아지거나 같은 버전의 내용이 바뀌면 쓰지 않는다', async (t) => {
  const { manifest, hand, registry } = place(t);
  hand(manifest(2));
  const models = registry();
  await models.prepare();
  for (const what of [manifest(1), manifest(2, { name: 'northpole-nano-other' })]) {
    hand(what); await models.prepare();
    assert.deepEqual([models.status().using?.name, refused(models)], ['northpole-nano-2', ['order']]);
  }
});

test('다시 켰을 때 새 판이 잘못됐으면 마지막 정상 판을 쓴다', async (t) => {
  const { manifest, hand, registry, weights } = place(t);
  hand(manifest(1));
  const before = registry();
  await before.prepare(); before.close();
  hand(manifest(2, { files: { 'v2.safetensors': { sha256: sha('다름'), size: 9 } } }));
  const after = registry();
  await after.prepare();
  assert.deepEqual([after.status().using?.version, refused(after)], [1, ['files']]);
  after.close();
  // It is checked again as well.
  writeFileSync(join(weights, 'v1.safetensors'), 'weightz 1');
  const changed = registry();
  await changed.prepare();
  assert.equal(changed.status().phase, 'apple');
});

test('두 번 이어서 실패하면 그 듣기는 Apple만 쓰고, 한 번 다시 켠 뒤 또 고장 나면 이전 판으로 간다', async (t) => {
  const { manifest, hand, registry } = place(t);
  hand(manifest(1));
  const models = registry({}, (_, { id }) => { if (id === 'northpole-nano-2') throw new Error('끊김'); return id; });
  await models.prepare(); hand(manifest(2)); await models.prepare();
  for (const next of [2, 1]) {
    const finals = models.open();
    assert.equal(await finals.final(pcm), undefined);
    assert.equal(models.status().using?.version, 2);
    assert.equal(await finals.final(pcm), undefined);
    await models.prepare();
    assert.equal(models.status().using?.version, next);
    assert.equal(await finals.final(pcm), undefined);
    finals.close(); await models.prepare();
  }
  assert.deepEqual([models.status().finals.failed, refused(models)], [4, ['broke']]);
  assert.equal((await models.open().final(pcm))?.text, 'northpole-nano-1');
});

test('너무 오래 걸리면 기다리지 않고, 닫는 도중의 실패는 고장으로 세지 않는다', async (t) => {
  const { manifest, hand, registry, disposed } = place(t);
  hand(manifest(1));
  const models = registry({ finalMs: 20 }, () => new Promise<string>(() => {}));
  await models.prepare();
  const slow = models.open();
  assert.equal(await slow.final(pcm), undefined);
  assert.equal(await slow.final(pcm), undefined);
  assert.deepEqual([disposed.length, models.status().finals.failed], [1, 2]);
  slow.close(); await models.prepare();
  const left = models.open(), waiting = left.final(pcm);
  left.close();
  assert.equal(await waiting, undefined);
  assert.deepEqual([disposed.length, models.status().finals.failed], [1, 2]);
});

test('한 문장만 실패하거나 부른 쪽이 그만두면 모델을 그대로 쓴다', async (t) => {
  const { manifest, hand, registry, disposed } = place(t);
  hand(manifest(1));
  let turn = 0;
  const models = registry({}, (_, model, signal) => {
    if (++turn % 2) return model.id;
    if (turn % 4) throw new Error('같은 말을 되풀이함');
    return new Promise<string>((_, fail) => signal!.addEventListener('abort', () => fail(new Error('그만둠'))));
  });
  await models.prepare();
  const finals = models.open();
  for (let round = 0; round < 3; round++) {
    assert.equal((await finals.final(pcm))?.text, 'northpole-nano-1');
    assert.equal(await finals.final(pcm), undefined);
    assert.equal((await finals.final(pcm))?.text, 'northpole-nano-1');
    const stop = new AbortController(), waiting = finals.final(pcm, stop.signal);
    stop.abort();
    assert.equal(await waiting, undefined);
  }
  assert.deepEqual([disposed.length, models.status().finals.failed], [0, 3]);
});

test('적재가 끝나지 않으면 닫고, 준비 중에 켠 듣기는 준비된 다음 문장부터 쓴다', async (t) => {
  const { manifest, hand, registry, disposed } = place(t);
  hand(manifest(1));
  const stuck = registry({ loadMs: 20, start: (model) => ({ state: () => new Promise(() => {}), open: () => assert.fail(), dispose() { disposed.push(model.id); } }) });
  await stuck.prepare();
  assert.deepEqual([refused(stuck), disposed.length], [['load'], 1]);
  const models = registry(), finals = models.open();
  assert.equal(await finals.final(pcm), undefined);
  await models.prepare();
  assert.equal((await finals.final(pcm))?.text, '들은 말');
});

test('오래 쓰지 않으면 내려놓고, 닫으면 준비 중이던 것도 남기지 않는다', async (t) => {
  const { manifest, hand, registry, started, disposed } = place(t);
  hand(manifest(1));
  const models = registry({ idleMs: 20 });
  await models.prepare();
  const finals = models.open();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(disposed.length, 0);
  finals.close(); await models.prepare();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual([disposed.length, models.status().phase], [1, 'apple']);
  await models.prepare();
  assert.deepEqual([started.length, models.status().phase], [2, 'ready']);
  models.close();
  const other = registry(), preparing = other.prepare();
  other.close(); await preparing;
  assert.equal(started.length, disposed.length);
  assert.equal(await other.open().final(pcm), undefined);
});

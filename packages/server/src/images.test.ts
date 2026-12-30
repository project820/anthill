import { sampleContactFlow } from '../../core/src/sample.fixture.ts';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { applyOps, deckIn, type MakeSpec } from '@aflow/core';
import { engineState, EngineOff, fileType, grokFilm, grokPaint, type Paint, type Painters } from './images.ts';
import { Runner } from './runner.ts';
import { Store } from './store.ts';

const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(2000)]), clip = Buffer.concat([Buffer.from('00000018', 'hex'), Buffer.from('ftypmp42'), Buffer.alloc(2000)]);
async function place(t: TestContext) { const dir = await mkdtemp(join(tmpdir(), 'aflow-images-test-')); t.after(() => rm(dir, { recursive: true, force: true })); return dir; }
async function fake(dir: string, name: string, script: string) { const path = join(dir, name); await writeFile(path, '#!' + process.execPath + '\nconst fs=require("node:fs"),args=process.argv.slice(2),flag=(n)=>args[args.indexOf(n)+1];\n' + script, { mode: 0o755 }); return path; }

test('Grok은 그리는 도구만 받고, 폴더에 남긴 그림을 돌려준다', async (t) => {
  const dir = await place(t), bytes = JSON.stringify(png.toString('base64'));
  const draws = await fake(dir, 'draws', 'if(flag("--tools")!=="image_gen"||!/run_terminal|use_tool/.test(flag("--disallowed-tools"))||!flag("-p").includes("16:9")||!flag("-p").includes("a red boat"))process.exit(3);fs.writeFileSync(flag("--cwd")+"/made.png",Buffer.from(' + bytes + ',"base64"));console.log(JSON.stringify({text:"done"}));');
  assert.deepEqual(await grokPaint(draws)('a red boat', '16:9', { timeoutMs: 5000 }), png);
  const says = (text: string) => fake(dir, 'says' + text.length, 'console.log(' + JSON.stringify(JSON.stringify({ text })) + ')');
  await assert.rejects(grokFilm(await says('Video is unavailable under Zero Data Retention.'))('x', '1:1', { timeoutMs: 5000 }), (error: Error) => error instanceof EngineOff && /\/privacy/.test(error.message));
  await assert.rejects(grokPaint(await says('I would rather not draw this.'))('x', '1:1', { timeoutMs: 5000 }), (error: Error) => !(error instanceof EngineOff) && /rather not/.test(error.message));
  assert.deepEqual([fileType(png), fileType(clip), fileType(Buffer.from([0xff, 0xd8, 0, 0]))], ['.png', '.mp4', '.jpg']);
  assert.deepEqual(await engineState(join(dir, 'missing')), { installed: false, ready: false });
  assert.deepEqual(await engineState(await fake(dir, 'out', 'console.log("You are not logged in")')), { installed: true, ready: false });
});

/** Runs one step that makes something, with a stand-in for the model and for the engine. */
async function made(t: TestContext, makes: MakeSpec, painters: Painters, reply?: object) {
  const dir = await place(t), images = join(dir, 'images');
  const cards = ['하나', '둘', '셋'].map((title) => ({ kicker: '', title, body: '', source: '', scene: 'scene ' + title }));
  const codex = await fake(dir, 'codex', 'fs.writeFileSync(flag("-o"),' + JSON.stringify(JSON.stringify(reply ?? { blocked: '', locale: 'ko', accent: '#ff8a3d', style: 'oil', cards })) + ')');
  const store = new Store(':memory:');
  const doc = applyOps(sampleContactFlow(), [...['check_contact', 'has_contact', 'read_card', 'approve', 'register'].map((id) => ({ op: 'node.delete' as const, id })),
    { op: 'node.add', node: { id: '그리기.1', kind: 'agent', title: '그리기', agent: 'codex', model: 'm', makes } },
    { op: 'edge.add', edge: { id: 'a', source: 'start', target: '그리기.1' } }, { op: 'edge.add', edge: { id: 'b', source: '그리기.1', target: 'end' } }]);
  store.saveDoc(doc);
  let ended = () => {};
  const over = new Promise<void>((done) => { ended = done; });
  const runner = new Runner(store, { executables: { codex }, imagesDir: images, painters, onChange: (run) => { if (run.steps.some((step) => step.node_id === '그리기.1' && ['done', 'failed'].includes(step.status))) ended(); } });
  const { run } = runner.create(doc, {}, 'test');
  runner.startAuto(run.id, ['codex']);
  await over;
  const step = store.run(run.id)!.steps.find((one) => one.node_id === '그리기.1')!;
  return { step, deck: deckIn(step.output), files: await readdir(join(images, run.id)).catch(() => [] as string[]) };
}
const paint: Paint = async () => png;

test('장면마다 그림을 그려 파일로 남기고 결과에 이름을 적는다', async (t) => {
  const asked: string[] = [], { step, deck, files } = await made(t, { kind: 'images', ratio: '4:5', engine: 'grok', style: '유화' }, { grok: async (scene, ratio, options) => { asked.push([scene, ratio, options.wordsOver].join('|')); return png; } });
  assert.equal(step.status, 'done');
  assert.deepEqual([...deck!.items.map((card) => card.image)].sort(), files.sort());
  assert.equal(files.length, 3);
  assert.ok(asked.includes('oil\nscene 하나|4:5|false'));
});
test('카드는 그림이 실패해도 남고, 이미지는 만든 것만 남는다', async (t) => {
  let tries = 0;
  const some: Paint = async (scene) => { if (scene.includes('둘')) { tries++; throw new Error('바쁩니다'); } return png; };
  const cards = await made(t, { kind: 'cards', ratio: '2:3', engine: 'codex' }, { codex: some });
  assert.deepEqual([cards.deck!.items.map((card) => !!card.image), tries], [[true, false, true], 2]);
  assert.match(String((cards.step.output as { answer: string }).answer), /그중 1장은 만들지 못했습니다\. 그 자리는 색 배경/);
  const images = await made(t, { kind: 'images', ratio: '1:1', engine: 'codex' }, { codex: some });
  assert.deepEqual(images.deck!.items.map((card) => card.title), ['하나', '셋']);
});
test('엔진이 아예 거절하면 다시 묻지 않고 이유를 알린다. 영상은 영상 엔진이 만든다', async (t) => {
  let asked = 0;
  const off = await made(t, { kind: 'video', ratio: '16:9', engine: 'grok' }, { grok: paint, film: async () => { asked++; throw new EngineOff('/privacy를 바꿔 주세요.'); } });
  assert.deepEqual([off.step.status, /영상을 만들지 못했습니다.*\/privacy/.test(JSON.stringify(off.step.error)), asked <= 3], ['failed', true, true]);
  const film = await made(t, { kind: 'video', ratio: '16:9', engine: 'grok' }, { film: async () => clip });
  assert.ok(film.files.every((name) => name.endsWith('.mp4')));
});
test('그릴 내용이 없다고 하면 빈 결과 대신 이유를 남기고 멈춘다', async (t) => {
  const { step } = await made(t, { kind: 'cards', ratio: '2:3', engine: 'none' }, {}, { blocked: '앞 단계에 원고가 없습니다.', accent: '', style: '', cards: [] });
  assert.equal(step.status, 'failed');
  assert.match(JSON.stringify(step.error), /원고가 없습니다/);
});
test('도중에 멈추면 이미 그린 파일도 남기지 않는다', async (t) => {
  const dir = await place(t), images = join(dir, 'images'), store = new Store(':memory:');
  const codex = await fake(dir, 'codex', 'fs.writeFileSync(flag("-o"),' + JSON.stringify(JSON.stringify({ blocked: '', locale: 'ko', accent: '', style: '', cards: ['하나', '둘'].map((title) => ({ kicker: '', title, body: '', source: '', scene: 'scene ' + title })) })) + ')');
  const doc = applyOps(sampleContactFlow(), [...['check_contact', 'has_contact', 'read_card', 'approve', 'register'].map((id) => ({ op: 'node.delete' as const, id })),
    { op: 'node.add', node: { id: 'n', kind: 'agent', title: '그리기', agent: 'codex', model: 'm', makes: { kind: 'images', ratio: '1:1', engine: 'codex' } } },
    { op: 'edge.add', edge: { id: 'a', source: 'start', target: 'n' } }, { op: 'edge.add', edge: { id: 'b', source: 'n', target: 'end' } }]);
  store.saveDoc(doc);
  let waiting = () => {};
  const held = new Promise<void>((done) => { waiting = done; });
  const runner = new Runner(store, { executables: { codex }, imagesDir: images, painters: { codex: (scene, _, { signal }) => scene.includes('하나') ? paint(scene, '1:1', { timeoutMs: 1 }) : new Promise((_done, fail) => { signal!.addEventListener('abort', () => fail(new Error('stopped'))); setTimeout(waiting, 100); }) } });
  const { run } = runner.create(doc, {}, 'test');
  runner.startAuto(run.id, ['codex']);
  await held;
  assert.equal((await readdir(join(images, run.id))).length, 1);
  runner.cancel(run.id, 'test');
  for (let i = 0; i < 50 && (await readdir(join(images, run.id))).length; i++) await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual(await readdir(join(images, run.id)), []);
});

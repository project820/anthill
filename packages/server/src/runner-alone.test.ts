import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { normalizeEdge, normalizeNode, runView, type FlowDoc, type FlowNode } from '@aflow/core';
import { Runner } from './runner.ts';
import { Store } from './store.ts';

/** A board that runs with nobody there. Stands in for claude: writes down each step it is given, and holds the one that is named until told otherwise. */
async function unattended(t: TestContext, nodes: Partial<FlowNode>[], held = '') {
  const folder = await mkdtemp(join(tmpdir(), 'aflow-alone-')), fake = join(folder, 'claude'), log = join(folder, 'log'), hold = join(folder, 'hold');
  await writeFile(fake, '#!' + process.execPath + '\nconst fs=require("node:fs");const name=/단계: (.*)/.exec(fs.readFileSync(0,"utf8"))[1];fs.appendFileSync(' + JSON.stringify(log) + ',name+"\\n");' +
    'const done=()=>console.log(JSON.stringify({structured_output:{answer:name}}));if(name===fs.readFileSync(' + JSON.stringify(hold) + ',"utf8"))setTimeout(()=>{},60000);else done();', { mode: 0o755 });
  await writeFile(hold, held);
  const doc: FlowDoc = { flow: { id: 'alone', title: '혼자', layout: 'LR', rev: 0, mode: 'concept', created_at: '', updated_at: '' },
    nodes: nodes.map((node) => normalizeNode({ kind: 'agent', agent: 'claude', ...node, title: node.title ?? node.id } as FlowNode)),
    edges: nodes.slice(1).map((node, i) => normalizeEdge({ id: 'e' + i, source: nodes[i].id!, target: node.id! })) };
  const path = join(folder, 'db'), store = new Store(path);
  store.saveDoc(doc);
  t.after(async () => { store.close(); await rm(folder, { recursive: true, force: true }); });
  const asked = async () => (await readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean);
  const until = async (done: () => boolean | Promise<boolean>) => { for (let i = 0; i < 200 && !await done(); i++) await new Promise((next) => setTimeout(next, 25)); assert.ok(await done()); };
  return { folder, doc, store, asked, until, release: (name = '') => writeFile(hold, name), options: { cwd: folder, executables: { claude: fake } } };
}

test('실행을 맡긴 보드는 서버가 꺼졌다 켜져도 누가 이어 달라고 하지 않아도 끝까지 돈다', async (t) => {
  const { doc, store, asked, until, release, options } = await unattended(t, [{ id: '하나' }, { id: '둘' }, { id: '셋' }], '둘');
  const runner = new Runner(store, options), { run: { id } } = runner.create(runView(doc), {}, 'test');
  runner.startAuto(id, ['claude']);
  await until(async () => (await asked()).length === 2);
  await runner.close();
  await release();
  const restarted = new Runner(store, options);
  try {
    restarted.recover();
    await until(() => restarted.get(id).run.status !== 'running');
    assert.equal(restarted.get(id).run.status, 'completed');
    // What was done stays done. Only the step that was cut off is asked once more.
    assert.deepEqual(await asked(), ['하나', '둘', '둘', '셋']);
  } finally { await restarted.close(); }
});

test('같은 단계가 서버를 다시 켤 때마다 끊기면 두 번째에는 이유를 남기고 멈춘다', async (t) => {
  const { doc, store, asked, until, options } = await unattended(t, [{ id: '하나' }], '하나');
  let runner = new Runner(store, options);
  const { run: { id } } = runner.create(runView(doc), {}, 'test');
  runner.startAuto(id, ['claude']);
  for (const times of [1, 2]) {
    await until(async () => (await asked()).length === times);
    await runner.close();
    runner = new Runner(store, options);
    runner.recover();
  }
  try {
    const { run, steps } = runner.get(id), step = steps.find(({ node_id }) => node_id === '하나')!;
    assert.equal(run.status, 'failed');
    assert.match(step.error!, /두 번/);
    await new Promise((next) => setTimeout(next, 200));
    assert.equal((await asked()).length, 2);
  } finally { await runner.close(); }
});

test('멈춘 실행은 서버를 다시 켜도 되살아나지 않는다', async (t) => {
  const { doc, store, asked, until, release, options } = await unattended(t, [{ id: '하나' }, { id: '둘' }], '하나');
  const runner = new Runner(store, options), { run: { id } } = runner.create(runView(doc), {}, 'test');
  runner.startAuto(id, ['claude']);
  await until(async () => (await asked()).length === 1);
  runner.cancel(id, 'test');
  await runner.close();
  await release();
  const restarted = new Runner(store, options);
  try {
    restarted.recover();
    await new Promise((next) => setTimeout(next, 200));
    assert.equal(restarted.get(id).run.status, 'cancelled');
    assert.equal((await asked()).length, 1);
  } finally { await restarted.close(); }
});

test('시작하기 전에 서버가 꺼진 명령은 켜진 뒤 한 번 실행한다', async (t) => {
  for (const effects of ['none', 'external'] as const) {
    const { folder, doc, store, asked, until } = await unattended(t, [{ id: '명령', kind: 'task', effects }]);
    doc.nodes[0].run = ['/bin/sh', '-c', 'echo 했음 >> ' + JSON.stringify(join(folder, 'log'))];
    let closed: Promise<void> | undefined;
    const runner: Runner = new Runner(store, { cwd: folder, passes: () => true, onChange: ({ steps }) => { if (steps.some(({ status }) => status === 'running')) closed ??= runner.close(); } }), { run: { id } } = runner.create(runView(doc), {}, 'test');
    await until(() => !!closed);
    await closed;
    assert.deepEqual([(await asked()).length, runner.get(id).steps.find(({ node_id }) => node_id === '명령')!.status], [0, 'approved']);
    const restarted = new Runner(store, { cwd: folder, passes: () => true });
    try {
      restarted.recover();
      await until(() => restarted.get(id).run.status === 'completed');
      assert.deepEqual(await asked(), ['했음']);
    } finally { await restarted.close(); }
  }
});


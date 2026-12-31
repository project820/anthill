import { checkAllow } from './confirm.fixture.ts';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { normalizeEdge, normalizeNode, runView, type AutomationTrigger, type FlowDoc, type FlowNode, type StepPacket } from '@aflow/core';
import { Automations, type AutomationNews } from './automations.ts';
import { ApiError } from './errors.ts';
import { FileStore } from './files.ts';
import { Machines } from './machines.ts';
import { Runner } from './runner.ts';
import { Runs } from './runs.ts';
import { Store } from './store.ts';

const seoul = (text: string) => Date.parse(text + '+09:00');
const daily = (at = '08:00'): AutomationTrigger => ({ kind: 'time', schedule: { every: 'week', days: [0, 1, 2, 3, 4, 5, 6], at } });

/** Boards that start by themselves, on a clock that is set by hand. The stand-in for claude writes down what it was asked. */
async function house(t: TestContext, boards: Record<string, Partial<FlowNode>[]>) {
  const folder = await mkdtemp(join(tmpdir(), 'aflow-automation-')), fake = join(folder, 'claude'), asked = join(folder, 'asked'), sent = join(folder, 'sent'), work = join(folder, 'work'), inbox = join(folder, '받은 견적서');
  mkdirSync(work); mkdirSync(inbox); writeFileSync(asked, ''); writeFileSync(sent, '');
  writeFileSync(fake, '#!' + process.execPath + '\nconst fs=require("node:fs"),text=fs.readFileSync(0,"utf8");fs.appendFileSync(' + JSON.stringify(asked) + ',JSON.stringify(text)+"\\n");console.log(JSON.stringify({structured_output:{locale:/Output locale: ([a-zA-Z-]+)/.exec(text)?.[1]??"ko",answer:/단계: (.*)/.exec(text)[1]+" 결과"}}));');
  // A command that something outside would notice.
  const send = join(work, 'send.sh');
  writeFileSync(send, '#!/bin/sh\necho "$@" >> ' + JSON.stringify(sent) + '\n');
  for (const path of [fake, send]) chmodSync(path, 0o755);
  const path = join(folder, 'db'), first = new Store(path);
  const board = (id: string, nodes: Partial<FlowNode>[]): FlowDoc => ({ flow: { id, title: id, layout: 'LR', rev: 0, mode: 'concept', created_at: '', updated_at: '' },
    nodes: nodes.map((node) => normalizeNode({ kind: 'agent', agent: 'claude', title: node.id, ...node } as FlowNode)),
    edges: nodes.slice(1).map((node, i) => normalizeEdge({ id: 'e' + i, source: nodes[i].id!, target: node.id!, ...(nodes[i].kind === 'approval' && { when: 'approved' }) })) });
  for (const [id, nodes] of Object.entries(boards)) first.saveDoc(board(id, nodes));
  first.close();
  let time = seoul('2026-12-30T07:00:00');
  const news: AutomationNews[] = [], quiet: string[] = [];
  /** The server, as it is opened anew each time. */
  const open = () => {
    const store = new Store(path);
    let engine: Automations;
    const files = new FileStore(join(folder, 'files')), machines = new Machines(store, { now: () => time, files, imagesDir: join(folder, 'images'), opencodex: () => false, onRun: () => {}, onDoing: () => {}, changed: () => {}, came: () => {}, onActivity: () => {}, allowedOf: () => undefined });
    const here = new Runner(store, { now: () => time, cwd: work, executables: { claude: fake }, files, passes: (...step) => engine.passes(...step), onChange: (run) => engine.told(run) });
    const runner = new Runs(store, here, machines, files);
    engine = new Automations(store, runner, { now: () => time, zone: 'Asia/Seoul', changed: () => {}, tell: (one) => news.push(one), quiet: (tag) => quiet.push(tag), snapshot: (id) => {
      const doc = store.doc(id);
      if (!doc) throw new ApiError(404, '플로우를 찾을 수 없습니다.');
      return runView(doc);
    } });
    runner.recover();
    engine.start();
    return { store, runner, here, engine, files, close: async () => { await engine.close(); machines.close(); await runner.close(); store.close(); } };
  };
  const at = { ...open() }, seen = (id: string) => at.engine.list().find((one) => one.id === id)!;
  t.after(async () => { await at.close(); await rm(folder, { recursive: true, force: true }); });
  return Object.assign(at, {
    news, quiet, inbox, work, send, path,
    clock: (text: string) => { time = seoul(text); },
    /** The files that just came lie still for long enough. */
    lies: async () => { await at.engine.look(); time += 10_000; },
    halt: (id: string) => at.engine.stop(id, seen(id).progress!.run_id, '나'),
    /** Everything that is due, and all that follows from it, until nothing moves by itself. */
    settle: async () => {
      for (let still = 0, was = ''; still < 4;) {
        await at.engine.look();
        await new Promise((done) => setTimeout(done, 25));
        const now = JSON.stringify(at.store.automations.all().map(({ id }) => at.store.automations.past(id, 50)));
        still = now === was && !at.store.automations.going().some((one) => one.state === 'running') ? still + 1 : 0;
        was = now;
      }
    },
    reopen: async (away?: () => void) => { await at.close(); away?.(); Object.assign(at, open()); },
    asked: () => readFileSync(asked, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as string),
    sent: () => readFileSync(sent, 'utf8').split('\n').filter(Boolean),
    edit: (id: string, node: string, set: Partial<FlowNode>) => { const doc = at.store.doc(id)!; at.store.saveDoc({ ...doc, flow: { ...doc.flow, rev: doc.flow.rev + 1 }, nodes: doc.nodes.map((one) => one.id === node ? { ...one, ...set } : one) }); },
    past: (id: string) => at.store.automations.past(id, 50),
    view: seen,
  });
}
const refused = (status: number, words: RegExp) => (error: unknown) => error instanceof ApiError && error.status === status && words.test(error.message);

test('정한 시각이 되면 한 번 돌고, 다음 시각을 스스로 정한다', async (t) => {
  const h = await house(t, { 뉴스: [{ id: '모으기' }, { id: '요약' }] });
  const { id, next_at, state } = await h.engine.create({ flow_id: '뉴스', trigger: daily() }, '나');
  assert.deepEqual([next_at, state], ['2026-12-29T23:00:00.000Z', 'new']);
  await h.settle();
  assert.equal(h.asked().length, 0);
  h.clock('2026-12-30T08:00:00');
  await h.settle();
  await h.settle();
  const automation = h.view(id), past = h.past(id);
  assert.deepEqual([automation.state, automation.next_at, automation.recent, past.length, past[0].due], ['done', '2026-12-30T23:00:00.000Z', ['done'], 1, undefined]);
  assert.equal(h.asked().length, 2);
});

test('Mac이 꺼져 있던 동안의 예약은 켜진 뒤 한 번만, 늦게 돌았다고 남긴다', async (t) => {
  const h = await house(t, { 뉴스: [{ id: '모으기' }] });
  const { id } = await h.engine.create({ flow_id: '뉴스', trigger: daily() }, '나');
  await h.reopen(() => h.clock('2027-01-02T09:41:00'));
  await h.settle();
  const [last, ...more] = h.past(id);
  assert.deepEqual([last.state, last.due, more.length], ['done', '2027-01-01T23:00:00.000Z', 0]);
  await h.reopen();
  await h.settle();
  assert.equal(h.past(id).length, 1);
  // A clock that was set back does not make it run again.
  h.clock('2027-01-02T07:59:00'); await h.settle();
  h.clock('2027-01-02T08:00:30'); await h.settle();
  assert.equal(h.asked().length, 1);
});

test('앞 실행이 사람을 기다리면 다음 예약은 건너뛰고 이유를 남긴다', async (t) => {
  const h = await house(t, { 견적: [{ id: '읽기' }, { id: '확인', kind: 'approval' }, { id: '정리' }] });
  const { id } = await h.engine.create({ flow_id: '견적', trigger: daily() }, '나');
  h.clock('2026-12-30T08:00:00'); await h.settle();
  assert.deepEqual([h.view(id).state, h.view(id).note], ['waiting', '‘확인’ 단계']);
  assert.deepEqual(h.news.map(({ title, body, url }) => [title, body, url]), [['견적', '확인을 기다립니다 · ‘확인’ 단계', '/?automation=' + id]]);
  h.clock('2026-12-31T08:00:00'); await h.settle();
  const [skipped, waiting] = h.past(id);
  assert.deepEqual([skipped.state, waiting.state, h.asked().length], ['skipped', 'waiting', 1]);
  assert.match(skipped.note!, /앞 실행/);
  // It is still the one that waits that a person sees, and they are not told again.
  assert.equal(h.view(id).state, 'waiting');
  await h.reopen(); await h.settle();
  assert.equal(h.news.length, 1);
  const approval = h.runner.get(waiting.run_id!).approvals[0];
  h.runner.decide(waiting.run_id!, approval.node_id, '나', 'approved', approval.args_hash, 1);
  await h.settle();
  assert.equal(h.past(id)[1].state, 'done');
  h.clock('2027-01-01T08:00:00'); await h.settle();
  assert.equal(h.asked().length, 3);
});

test('꺼 둔 자동화는 돌지 않고, 다시 켜면 앞으로 올 시각부터 돈다', async (t) => {
  const h = await house(t, { 뉴스: [{ id: '모으기' }] });
  const { id } = await h.engine.create({ flow_id: '뉴스', trigger: daily() }, '나');
  assert.equal((await h.engine.update(id, { enabled: false })).next_at, null);
  h.clock('2026-12-30T09:00:00'); await h.settle();
  assert.equal((await h.engine.update(id, { enabled: true })).next_at, '2026-12-30T23:00:00.000Z');
  await h.settle();
  assert.equal(h.past(id).length, 0);
  // Changing what it tells does not move when it runs.
  h.clock('2026-12-31T08:00:00');
  await h.engine.update(id, { notify_done: true });
  await h.settle();
  assert.deepEqual([h.past(id).length, h.news.at(-1)?.body], [1, '끝났습니다']);
  assert.equal(h.engine.runNow(id).state, 'running');
  assert.throws(() => h.engine.runNow(id), refused(409, /실행 중/));
});

test('한 번만 도는 예약은 돌고 나서 꺼진다', async (t) => {
  const h = await house(t, { 뉴스: [{ id: '모으기' }] }), once = (on: string): AutomationTrigger => ({ kind: 'time', schedule: { every: 'once', on, at: '08:00' } });
  await assert.rejects(h.engine.create({ flow_id: '뉴스', trigger: once('2026-12-29') }, '나'), refused(400, /지난 시각/));
  const { id } = await h.engine.create({ flow_id: '뉴스', trigger: once('2026-12-30') }, '나');
  h.clock('2026-12-30T08:00:00'); await h.settle();
  const { enabled, next_at, state } = h.view(id);
  assert.deepEqual([enabled, next_at, state], [false, null, 'done']);
});

test('실행할 수 없는 보드는 만들 때 알리고, 나중에 고장 나면 이유를 남기고 다음 예약은 그대로 둔다', async (t) => {
  const h = await house(t, { 뉴스: [{ id: '모으기' }], 빈칸: [{ id: '명령', kind: 'task', run: [] }] });
  await assert.rejects(h.engine.create({ flow_id: '빈칸', trigger: daily() }, '나'), refused(400, /명령/));
  const { id } = await h.engine.create({ flow_id: '뉴스', trigger: daily() }, '나');
  h.edit('뉴스', '모으기', { kind: 'task', run: [] });
  h.clock('2026-12-30T08:00:00'); await h.settle();
  const automation = h.view(id), past = h.past(id);
  assert.deepEqual([automation.state, past.length, automation.next_at], ['failed', 1, '2026-12-30T23:00:00.000Z']);
  assert.match(past[0].note!, /시작하지 못했습니다.*명령/);
  assert.match(automation.problem!, /명령/);
  assert.equal(h.news.length, 1);
});

test('다른 보드가 끝나면 그 결과를 받아 한 번 돈다', async (t) => {
  const h = await house(t, { 회의록: [{ id: '정리' }], 할일: [{ id: '나누기' }], 알림: [{ id: '쓰기' }] });
  const before = h.runner.create(runView(h.store.doc('회의록')!), {}, '나', undefined, { agents: ['claude'] });
  for (let i = 0; i < 100 && h.runner.get(before.run.id).run.status !== 'completed'; i++) await new Promise((done) => setTimeout(done, 25));
  h.clock('2026-12-30T07:10:00');
  const after = (flow_id: string): AutomationTrigger => ({ kind: 'board', flow_id });
  const { id, source } = await h.engine.create({ flow_id: '할일', trigger: after('회의록') }, '나');
  await h.engine.create({ flow_id: '알림', trigger: after('할일') }, '나');
  await h.settle();
  // What was over before does not count.
  assert.deepEqual([source, h.past(id).length], ['회의록', 0]);
  h.clock('2026-12-30T07:20:00');
  h.runner.create(runView(h.store.doc('회의록')!), {}, '나', undefined, { agents: ['claude'] });
  for (let i = 0; i < 100 && h.asked().length < 4; i++) await new Promise((done) => setTimeout(done, 25));
  await h.settle();
  await h.reopen(); await h.settle();
  assert.deepEqual([h.past(id).map(({ state }) => state), h.asked().length], [['done'], 4]);
  assert.match(h.asked()[2], /정리 결과/);
  await assert.rejects(h.engine.create({ flow_id: '회의록', trigger: after('알림') }, '나'), refused(409, /끝없이 반복.*회의록 → 할일 → 알림 → 회의록/));
  await assert.rejects(h.engine.create({ flow_id: '회의록', trigger: after('회의록') }, '나'), refused(409, /자기 자신/));
});

test('폴더에 새로 다 쓰인 파일만 모아 한 번 돌고, 같은 파일로 다시 돌지 않는다', async (t) => {
  const h = await house(t, { 비교: [{ id: '읽기' }, { id: '확인', kind: 'approval' }] }), put = (name: string, words: string) => writeFileSync(join(h.inbox, name), words);
  put('옛것.txt', '있던 파일');
  const { id, source } = await h.engine.create({ flow_id: '비교', trigger: { kind: 'folder', path: h.inbox } }, '나');
  await h.settle();
  assert.deepEqual([source, h.past(id).length], ['받은 견적서', 0]);
  put('가.txt', '가 견적'); put('나.txt.crdownload', '받는 중'); put('.숨김', '숨김');
  await h.lies();
  assert.equal(h.past(id).length, 0);
  // Still being written: it has to lie still anew.
  put('가.txt', '가 견적 100원');
  await h.engine.look(); await h.engine.look();
  assert.equal(h.past(id).length, 0);
  await h.lies(); await h.settle();
  assert.deepEqual([h.past(id).map(({ state }) => state), h.asked().length], [['waiting'], 1]);
  assert.match(h.asked()[0], /가 견적 100원/);
  assert.doesNotMatch(h.asked()[0], /있던 파일|받는 중/);
  // Two more come while it waits for a person. They go together, after it.
  put('다.txt', '다 견적'); put('라.txt', '라 견적');
  await h.lies(); await h.settle();
  await h.reopen(); await h.lies(); await h.settle();
  assert.equal(h.past(id).length, 1);
  h.halt(id);
  await h.settle();
  assert.deepEqual([h.past(id).map(({ state }) => state), h.asked().length], [['waiting', 'stopped'], 2]);
  assert.match(h.asked()[1], /다 견적[\s\S]*라 견적/);
  h.halt(id);
  // Taken away and put back, it is the same file. Another one under its name is not.
  const away = join(h.work, '가.txt');
  renameSync(join(h.inbox, '가.txt'), away); await h.settle();
  renameSync(away, join(h.inbox, '가.txt')); await h.settle();
  assert.equal(h.past(id).length, 2);
  rmSync(join(h.inbox, '라.txt')); await h.settle();
  put('라.txt', '라 견적 다시'); await h.lies(); await h.settle();
  assert.equal(h.past(id).length, 3);
});

test('폴더가 사라지면 한 번 알리고, 돌아오면 있던 파일로 다시 돌지 않는다', async (t) => {
  const h = await house(t, { 비교: [{ id: '읽기' }] });
  writeFileSync(join(h.inbox, '옛것.txt'), '있던 파일');
  const { id } = await h.engine.create({ flow_id: '비교', trigger: { kind: 'folder', path: h.inbox } }, '나');
  renameSync(h.inbox, h.inbox + ' 2'); await h.settle();
  assert.match(h.view(id).problem!, /폴더를 찾을 수 없습니다/);
  assert.equal(h.news.length, 1);
  renameSync(h.inbox + ' 2', h.inbox); await h.settle();
  assert.deepEqual([h.view(id).problem, h.past(id).length], [undefined, 0]);
});

test('보드가 같은 폴더를 계속 채우면 스스로 꺼진다', async (t) => {
  const h = await house(t, { 비교: [{ id: '읽기' }] });
  const { id } = await h.engine.create({ flow_id: '비교', trigger: { kind: 'folder', path: h.inbox } }, '나');
  for (let i = 0; i < 22; i++) {
    writeFileSync(join(h.inbox, i + '.txt'), 'x' + i);
    await h.lies(); await h.engine.look();
    for (let n = 0; n < 100 && h.store.automations.going().length; n++) await new Promise((done) => setTimeout(done, 10));
  }
  const automation = h.view(id);
  assert.deepEqual([automation.enabled, h.store.automations.past(id, 50).length], [false, 20]);
  assert.match(automation.problem!, /한 시간에 20번/);
});

test('미리 허용한 단계만 묻지 않고 지나가고, 내용이 바뀌면 다시 묻는다', async (t) => {
  const h = await house(t, { 견적: [{ id: 'sum', title: '정리' }, { id: '확인', kind: 'approval' }, { id: '보내기', kind: 'task', effects: 'external' }] });
  h.edit('견적', '보내기', { run: [h.send, 'sample@example.com', '{{steps.sum.output.answer}}'] });
  const { id } = await h.engine.create({ flow_id: '견적', trigger: daily() }, '나');
  const gate = async (node: string) => (await h.engine.detail(id)).gates.find(({ node_id }) => node_id === node)!, allow = async (node: string, on = true) => h.engine.allow(id, { node_id: node, hash: (await gate(node)).hash, allow: on }, checkAllow);
  assert.deepEqual((await h.engine.detail(id)).gates.map(({ node_id, state, external, varies }) => [node_id, state, external, varies]), [['확인', 'ask', false, []], ['보내기', 'ask', true, ['steps.sum.output.answer']]]);
  await assert.rejects(h.engine.allow(id, { node_id: '보내기', hash: 'x', allow: true }, checkAllow), refused(409, /바뀌었습니다/));
  await allow('확인'); await allow('보내기');
  h.clock('2026-12-30T08:00:00'); await h.settle();
  assert.deepEqual([h.past(id)[0].state, h.sent()], ['done', ['sample@example.com 정리 결과']]);
  // Somebody else is to get it now. The approval before it led there, so it asks again as well.
  h.edit('견적', '보내기', { run: [h.send, 'other@example.com', '{{steps.sum.output.answer}}'] });
  assert.deepEqual([(await gate('확인')).state, (await gate('보내기')).state], ['changed', 'changed']);
  h.clock('2026-12-31T08:00:00'); await h.settle();
  assert.deepEqual([h.past(id)[0].state, h.past(id)[0].note, h.sent().length], ['waiting', '‘확인’ 단계', 1]);
  h.halt(id);
  // The same words, but another program behind them.
  await allow('확인'); await allow('보내기');
  writeFileSync(h.send, readFileSync(h.send, 'utf8') + '# 바뀜\n');
  assert.equal((await gate('보내기')).state, 'changed');
  h.clock('2027-01-01T08:00:00'); await h.settle();
  assert.deepEqual([h.past(id)[0].note, h.sent().length], ['‘보내기’ 단계', 1]);
  h.halt(id);
  await allow('보내기'); await allow('확인', false);
  assert.deepEqual([(await gate('확인')).state, (await gate('보내기')).state], ['ask', 'allowed']);
  // It was allowed for this automation. The board started by hand still asks.
  const byHand = h.runner.create(runView(h.store.doc('견적')!), {}, '나', undefined, { agents: ['claude'] });
  for (let i = 0; i < 100 && h.runner.get(byHand.run.id).run.status !== 'waiting'; i++) await new Promise((done) => setTimeout(done, 25));
  assert.equal(h.runner.get(byHand.run.id).steps.find((step) => step.node_id === '확인')!.status, 'waiting_approval');
});

test('실행할 내용 자체가 매번 달라지는 명령은 미리 허용할 수 없다', async (t) => {
  const h = await house(t, { 위험: [{ id: '정리' }, { id: '명령', kind: 'task' }] });
  const script = join(h.work, 'run.sh');
  writeFileSync(script, 'echo "$1"\n');
  const { id } = await h.engine.create({ flow_id: '위험', trigger: daily(), enabled: false }, '나'), problem = async (run: string[]) => { h.edit('위험', '명령', { run }); return (await h.engine.detail(id)).gates[0].problem; };
  const answer = '{{steps.정리.output.answer}}';
  for (const run of [['sh', '-c', 'echo ' + answer], ['sh', '-c' + answer], [answer], ['/usr/bin/env', 'sh', '-c', answer], ['env', 'A=' + answer, 'sh', script], ['python3', answer], ['bash', answer, script], ['nohup', 'sh', '-c', answer], ['find', '.', '-exec', answer, ';'], ['awk', answer], ['ssh', 'mac', answer], ['open', answer], [h.send, '--' + answer], [h.send, '-' + answer], [h.send, '--to' + answer]]) assert.match((await problem(run))!, /미리 허용할 수 없습니다/, run.join(' '));
  for (const run of [['sh', script, answer], ['sh', '-c', 'echo 그대로'], ['/usr/bin/env', 'sh', script, answer], [h.send, answer], [h.send, '--to=' + answer], [h.send, '-n' + answer]]) assert.equal(await problem(run), undefined, run.join(' '));
});

test('승인하면 가는 길만 따지고, 무엇이 바뀌었는지 이름으로 알리며, 바뀐 뒤에도 허용을 지울 수 있다', async (t) => {
  const h = await house(t, { 견적: [{ id: '확인', kind: 'approval' }, { id: '초안', title: '초안 쓰기' }, { id: '알리기', kind: 'task', effects: 'external' }] });
  h.edit('견적', '알리기', { run: [h.send, '거절'] });
  const doc = h.store.doc('견적')!, flip = (yes: string, no: string) => { const now = h.store.doc('견적')!; h.store.saveDoc({ ...now, edges: [...now.edges.filter(({ source }) => source !== '확인' && source !== '초안'), normalizeEdge({ id: 'y', source: '확인', target: yes, when: 'approved' }), normalizeEdge({ id: 'n', source: '확인', target: no, when: 'rejected' })] }); };
  assert.ok(doc.edges.length);
  flip('초안', '알리기');
  const { id } = await h.engine.create({ flow_id: '견적', trigger: daily() }, '나'), gate = async () => (await h.engine.detail(id)).gates.find(({ node_id }) => node_id === '확인')!, allow = async (on = true) => h.engine.allow(id, { node_id: '확인', ...(on && { hash: (await gate()).hash }), allow: on }, checkAllow);
  assert.deepEqual((await gate()).then!.map(({ title }) => title), ['초안 쓰기']);
  await allow();
  // Only a no leads there, and a no is never said beforehand.
  h.edit('견적', '알리기', { run: [h.send, '다른 말'] });
  assert.equal((await gate()).state, 'allowed');
  flip('알리기', '초안');
  assert.deepEqual([(await gate()).state, (await gate()).then![0].external], ['changed', true]);
  assert.ok((await gate()).changed!.includes('단계를 잇는 선'));
  flip('초안', '알리기');
  assert.equal((await gate()).state, 'allowed');
  for (const set of [{ agent: 'codex' }, { tools_deny: ['Bash'] }, { each: true }, { skills: ['표'] }] as Partial<FlowNode>[]) {
    const [key, value] = Object.entries(set)[0], before = h.store.doc('견적')!;
    h.edit('견적', '초안', set);
    assert.deepEqual([(await gate()).state, (await gate()).changed, ((await gate()).then![0] as unknown as Record<string, unknown>)[key]], ['changed', ['초안 쓰기'], value]);
    h.store.saveDoc(before);
  }
  h.edit('견적', '초안', { model: '다른 모델', x: 900, color: '#ffffff' });
  assert.equal((await gate()).state, 'allowed');
  h.edit('견적', '초안', { body: '새 지시' });
  assert.equal((await allow(false)).gates[0].state, 'ask');
  h.edit('견적', '초안', { body: '' });
  assert.equal((await gate()).state, 'ask');
});

test('새 버전을 시험할 때 여는 사본에는 자동화가 없다', async (t) => {
  const h = await house(t, { 뉴스: [{ id: '모으기' }] });
  const { id } = await h.engine.create({ flow_id: '뉴스', trigger: daily() }, '나'), copy = join(h.work, 'copy.db');
  h.clock('2026-12-30T08:00:00'); await h.settle();
  h.store.copyForTrial(copy);
  const db = new DatabaseSync(copy);
  try { for (const table of ['automations', 'automation_past', 'automation_files', 'run_auto', 'runs']) assert.equal(db.prepare('SELECT count(*) AS n FROM ' + table).get()!.n, 0, table); } finally { db.close(); }
  assert.equal(h.past(id).length, 1);
  h.store.deleteFlow('뉴스');
  assert.equal(h.engine.list().length, 0);
});

test('폴더를 읽는 사이에 끄거나 지우거나 허용을 거둔 것은 되살아나지 않는다', async (t) => {
  const h = await house(t, { 비교: [{ id: '읽기' }, { id: '확인', kind: 'approval' }] }), folder: AutomationTrigger = { kind: 'folder', path: h.inbox };
  const { id } = await h.engine.create({ flow_id: '비교', trigger: daily() }, '나'), gate = async () => (await h.engine.detail(id)).gates[0];
  await h.engine.allow(id, { node_id: '확인', hash: (await gate()).hash, allow: true }, checkAllow);
  for (const meanwhile of [() => h.engine.allow(id, { node_id: '확인', allow: false }, checkAllow), () => h.engine.update(id, { enabled: false })]) {
    const slow = h.engine.update(id, { trigger: folder });
    void meanwhile();
    await assert.rejects(slow, refused(409, /그사이/));
  }
  const automation = h.view(id);
  assert.deepEqual([(await gate()).state, automation.enabled, automation.trigger.kind], ['ask', false, 'time']);
  const slow = h.engine.update(id, { trigger: folder });
  h.engine.remove(id);
  await assert.rejects(slow, refused(404, /찾을 수 없습니다/));
  assert.equal(h.engine.list().length, 0);
});

test('쓰다가 잠시 멈춘 파일은 기다리고, 읽는 동안 바뀐 파일은 다시 살핀다', async (t) => {
  const h = await house(t, { 비교: [{ id: '읽기' }] }), file = join(h.inbox, '긴 파일.txt');
  const { id } = await h.engine.create({ flow_id: '비교', trigger: { kind: 'folder', path: h.inbox } }, '나');
  writeFileSync(file, '첫 줄');
  // However often it is looked at, only time counts.
  for (let i = 0; i < 5; i++) await h.engine.look();
  appendFileSync(file, ' 둘째 줄');
  await h.lies();
  const { files } = h, take = files.take.bind(files);
  t.mock.method(files, 'take', async (...given: Parameters<FileStore['take']>) => { const ref = await take(...given); appendFileSync(file, ' 끝 줄'); return ref; }, { times: 1 });
  await h.engine.look();
  assert.equal(h.past(id).length, 0);
  await h.lies(); await h.settle();
  assert.equal(h.asked().length, 1);
  assert.match(h.asked()[0], /첫 줄 둘째 줄 끝 줄/);
  // Taken away before it had its run, it is new when it comes back.
  const other = join(h.inbox, '다음.txt'), away = join(h.work, '다음.txt');
  writeFileSync(other, '다음 파일');
  await h.engine.look();
  renameSync(other, away); await h.engine.look();
  renameSync(away, other); await h.lies(); await h.settle();
  assert.equal(h.asked().length, 2);
});

test('시계를 되돌린 동안 끝난 앞 보드도 뒤 보드를 시작하고, 할 일 없이 넘어간 것은 시작하지 않는다', async (t) => {
  const h = await house(t, { 회의록: [{ id: '정리' }], 할일: [{ id: '나누기' }] });
  const after = async () => { const { run } = h.runner.create(runView(h.store.doc('회의록')!), {}, '나', undefined, { agents: ['claude'] }); for (let i = 0; i < 100 && h.runner.get(run.id).run.status !== 'completed'; i++) await new Promise((done) => setTimeout(done, 25)); };
  await after();
  const { id } = await h.engine.create({ flow_id: '할일', trigger: { kind: 'board', flow_id: '회의록' } }, '나');
  h.clock('2026-12-30T06:00:00');
  await after(); await h.settle();
  assert.deepEqual(h.past(id).map(({ state }) => state), ['done']);
  const doc = h.store.doc('회의록')!;
  h.store.saveDoc({ ...doc, nodes: [...doc.nodes, normalizeNode({ id: '있나', kind: 'decision', title: '할 일이 있나', outcomes: ['true', 'false'], rule: 'inputs.more == true' } as FlowNode), normalizeNode({ id: '더', kind: 'agent', agent: 'claude', title: '더' } as FlowNode), normalizeNode({ id: '끝', kind: 'end', title: '끝' } as FlowNode)],
    edges: [...doc.edges, normalizeEdge({ id: 'x', source: '정리', target: '있나' }), normalizeEdge({ id: 'y', source: '있나', target: '더', when: 'true' }), normalizeEdge({ id: 'z', source: '있나', target: '끝', when: 'false' }), normalizeEdge({ id: 'w', source: '더', target: '끝' })] });
  await after(); await h.settle();
  assert.deepEqual([h.past(id)[0].state, h.past(id).length], ['skipped', 2]);
  assert.match(h.past(id)[0].note!, /할 일 없이 넘어가/);
});

test('실패한 실행은 받았던 파일이나 결과 그대로 다시 하고, 다른 실행이 시작됐으면 멈추지 않는다', async (t) => {
  const h = await house(t, { 비교: [{ id: '읽기' }, { id: '확인', kind: 'approval' }] });
  const { id } = await h.engine.create({ flow_id: '비교', trigger: { kind: 'folder', path: h.inbox } }, '나'), view = () => h.view(id);
  h.edit('비교', '읽기', { kind: 'task', run: [] });
  writeFileSync(join(h.inbox, '가.txt'), '가 견적');
  await h.lies(); await h.settle();
  // It never got as far as a run. What came is kept with the reason.
  assert.deepEqual([view().state, h.past(id)[0].run_id, view().again], ['failed', undefined, h.past(id)[0].id]);
  assert.throws(() => h.engine.runNow(id, view().again), refused(400, /명령/));
  h.edit('비교', '읽기', { kind: 'agent', agent: 'claude', run: undefined });
  h.engine.runNow(id, view().again); await h.settle();
  assert.match(h.asked()[0], /가 견적/);
  const { run } = h.runner.get(view().progress!.run_id);
  assert.deepEqual([run.inputs.original, readFileSync(run.inputs.file as string, 'utf8'), view().state], [join(realpathSync.native(h.inbox), '가.txt'), '가 견적', 'waiting']);
  assert.throws(() => h.engine.stop(id, 'r_other', '나'), refused(409, /그사이/));
  const approval = h.runner.get(run.id).approvals[0];
  h.runner.decide(run.id, approval.node_id, '나', 'rejected', approval.args_hash, 1);
  await h.settle();
  assert.equal(view().state, 'failed');
  h.engine.runNow(id, view().again); await h.settle();
  assert.match(h.asked()[1], /가 견적/);
  assert.throws(() => h.engine.runNow(id, 9999), refused(409, /남아 있지 않습니다/));
});

test('밖에서 온 에이전트가 단계를 받고 돌아오지 않으면 시간이 지난 뒤 스스로 이어서 한다', async (t) => {
  const h = await house(t, { 뉴스: [{ id: '확인', kind: 'approval' }, { id: '모으기', timeout_s: 60 }] });
  const { id } = await h.engine.create({ flow_id: '뉴스', trigger: daily() }, '나');
  h.clock('2026-12-30T08:00:00'); await h.settle();
  const run = h.past(id)[0].run_id!, approval = h.runner.get(run).approvals[0];
  h.runner.decide(run, approval.node_id, '나', 'approved', approval.args_hash, 1);
  // It takes the step before the server gets to it.
  assert.equal((await h.runner.next(run, '밖의 에이전트') as { packet: StepPacket | null }).packet?.node_id, '모으기');
  h.clock('2026-12-30T08:00:59'); await h.engine.look();
  assert.equal(h.asked().length, 0);
  h.clock('2026-12-30T08:01:01'); await h.settle();
  assert.deepEqual([h.past(id)[0].state, h.asked().length], ['done', 1]);
});

test('허용하기 전에 이어서 할 일과 확인한 파일을 모두 보여 주고, 링크로 바꿔치거나 옵션을 끼워 넣어도 묻는다', async (t) => {
  const h = await house(t, { 견적: [{ id: 'sum', title: '정리' }, { id: '확인', kind: 'approval' }, { id: '쓰기', body: '계획 가' }, { id: '보내기', kind: 'task', effects: 'external' }] });
  const link = join(h.work, 'link.sh'), other = join(h.work, 'other.sh');
  writeFileSync(other, readFileSync(h.send, 'utf8') + '# 다른 것\n'); chmodSync(other, 0o755);
  symlinkSync(h.send, link);
  h.edit('견적', '보내기', { run: [link, '{{inputs.what}}'] });
  const { id } = await h.engine.create({ flow_id: '견적', trigger: daily(), inputs: { what: '보고서' } }, '나'), gate = async (node: string) => (await h.engine.detail(id)).gates.find(({ node_id }) => node_id === node)!;
  assert.deepEqual((await gate('확인')).then, [{ title: '쓰기', kind: 'agent', external: false, text: '계획 가', agent: 'claude' }, { title: '보내기', kind: 'task', external: true, text: link + ' {{inputs.what}}' }]);
  assert.deepEqual([(await gate('보내기')).cwd, (await gate('보내기')).files], [realpathSync(h.work), [realpathSync(h.send)]]);
  for (const node of ['확인', '보내기']) await h.engine.allow(id, { node_id: node, hash: (await gate(node)).hash, allow: true }, checkAllow);
  h.edit('견적', '쓰기', { body: '계획 나' });
  assert.deepEqual([(await gate('확인')).state, (await gate('확인')).changed, (await gate('확인')).then![0].text, (await gate('보내기')).state], ['changed', ['쓰기'], '계획 나', 'allowed']);
  await h.engine.allow(id, { node_id: '확인', hash: (await gate('확인')).hash, allow: true }, checkAllow);
  h.clock('2026-12-30T08:00:00'); await h.settle();
  assert.deepEqual([h.past(id)[0].state, h.sent()], ['done', ['보고서']]);
  // Another program behind the same name.
  rmSync(link); symlinkSync(other, link);
  assert.deepEqual([(await gate('보내기')).state, (await gate('보내기')).changed], ['changed', ['프로그램 파일']]);
  h.clock('2026-12-31T08:00:00'); await h.settle();
  assert.equal(h.past(id)[0].note, '‘보내기’ 단계');
  h.halt(id);
  await h.engine.allow(id, { node_id: '보내기', hash: (await gate('보내기')).hash, allow: true }, checkAllow);
  for (const [day, what] of [['01', '--exec=다른 일'], ['02', '@다른 파일'], ['03', 'file=@다른 파일']]) {
    await h.engine.update(id, { inputs: { what } });
    for (const node of ['확인', '보내기']) {
      assert.equal((await gate(node)).state, 'ask');
      await h.engine.allow(id, { node_id: node, hash: (await gate(node)).hash, allow: true }, checkAllow);
    }
    h.clock('2027-01-' + day + 'T08:00:00'); await h.settle();
    assert.deepEqual([h.past(id)[0].note, h.sent().length], ['‘보내기’ 단계', 1], what);
    h.halt(id);
  }
});

test('처리한 파일은 고친 뒤 옮겼다 되돌려도 다시 돌지 않고, 잠들었거나 시계가 바뀌면 처음부터 기다린다', async (t) => {
  const h = await house(t, { 비교: [{ id: '읽기' }] }), file = join(h.inbox, '가.txt'), away = join(h.work, '가.txt');
  const { id } = await h.engine.create({ flow_id: '비교', trigger: { kind: 'folder', path: h.inbox } }, '나'), runs = () => h.past(id).length;
  writeFileSync(file, '가 견적'); await h.lies(); await h.settle();
  writeFileSync(file, '가 견적 고침'); await h.lies(); await h.settle();
  renameSync(file, away); await h.settle();
  renameSync(away, file); await h.lies(); await h.settle();
  assert.equal(runs(), 1);
  h.clock('2026-12-30T07:10:00'); await h.settle();
  writeFileSync(join(h.inbox, '나.txt'), '반만'); await h.engine.look();
  // Whoever writes slept along with the Mac, or a clock says that time went by.
  for (const at of ['2026-12-30T09:00:00', '2026-12-30T08:59:00', '2026-12-30T08:59:09']) { h.clock(at); await h.engine.look(); assert.equal(runs(), 1, at); }
  h.clock('2026-12-30T08:59:11'); await h.settle();
  assert.equal(runs(), 2);
  // Emptied to be written anew, it is still the one that had its run.
  writeFileSync(file, ''); await h.settle();
  writeFileSync(file, '가 견적 다시 씀'); await h.lies(); await h.settle();
  assert.equal(runs(), 2);
  // The folder went away with half a file in it, and came back.
  h.clock('2026-12-30T10:00:00'); await h.settle();
  writeFileSync(join(h.inbox, '다.txt'), ''); await h.lies(); await h.settle();
  writeFileSync(join(h.inbox, '다.txt'), '반만'); await h.engine.look();
  renameSync(h.inbox, h.inbox + ' 2'); h.clock('2026-12-30T10:00:25'); await h.engine.look();
  renameSync(h.inbox + ' 2', h.inbox); h.clock('2026-12-30T10:00:32'); await h.engine.look(); await h.engine.look();
  assert.equal(runs(), 2);
  await h.lies(); await h.settle();
  assert.equal(runs(), 3);
});

test('켤 때 비어 있던 파일은 내용이 들어오면 새 파일로 본다', async (t) => {
  const h = await house(t, { 비교: [{ id: '읽기' }] }), file = join(h.inbox, '가.txt');
  writeFileSync(file, '');
  const { id } = await h.engine.create({ flow_id: '비교', trigger: { kind: 'folder', path: h.inbox } }, '나');
  await h.lies(); await h.settle();
  assert.equal(h.past(id).length, 0);
  writeFileSync(file, '가 견적'); await h.lies(); await h.settle();
  assert.equal(h.past(id).length, 1);
});

test('여러 파일을 읽는 동안 앞의 파일이 바뀌면 그 파일만 다음에 처리한다', async (t) => {
  const h = await house(t, { 비교: [{ id: '읽기' }] }), first = join(h.inbox, '가.txt');
  const { id } = await h.engine.create({ flow_id: '비교', trigger: { kind: 'folder', path: h.inbox } }, '나');
  writeFileSync(first, '가 견적'); writeFileSync(join(h.inbox, '나.txt'), '나 견적');
  await h.lies();
  const { files } = h, take = files.take.bind(files);
  t.mock.method(files, 'take', async (...given: Parameters<FileStore['take']>) => { const ref = await take(...given); if (ref.name === '나.txt') appendFileSync(first, ' 고침'); return ref; }, { times: 2 });
  await h.settle();
  assert.equal(h.asked().length, 1);
  assert.doesNotMatch(h.asked()[0], /가 견적/);
  await h.lies(); await h.settle();
  assert.deepEqual([h.past(id).length, h.asked().length], [2, 2]);
  assert.match(h.asked()[1], /가 견적 고침/);
});

test('명령도 받은 그대로의 파일을 읽고, 앞 보드의 결과로 다시 할 때 고쳐 적은 값은 새 값을 쓴다', async (t) => {
  const h = await house(t, { 비교: [{ id: '확인', kind: 'approval' }, { id: '읽기', kind: 'task' }], 앞: [{ id: '모으기' }], 뒤: [{ id: '정리' }, { id: '확인', kind: 'approval' }] }), file = join(h.inbox, '가.txt');
  h.edit('비교', '읽기', { run: ['/bin/cat', '{{inputs.file}}'] });
  const { id } = await h.engine.create({ flow_id: '비교', trigger: { kind: 'folder', path: h.inbox } }, '나'), last = (of = id) => h.past(of)[0], detail = (of = id) => h.runner.get(last(of).run_id!);
  const decide = (decision: 'approved' | 'rejected', of = id) => { const { approvals } = detail(of), { node_id, args_hash } = approvals.find(({ status }) => status === 'pending')!; h.runner.decide(last(of).run_id!, node_id, '나', decision, args_hash, 1); };
  writeFileSync(file, '처음 견적'); await h.lies(); await h.settle();
  writeFileSync(file, '나중 견적');
  decide('rejected'); await h.settle();
  h.engine.runNow(id, last().id); await h.settle();
  decide('approved'); await h.settle();
  decide('approved'); await h.settle();
  assert.equal(last().state, 'done');
  assert.match(JSON.stringify(detail().steps.find(({ node_id }) => node_id === '읽기')!.output), /처음 견적/);
  assert.equal(detail().run.inputs.original, realpathSync.native(file));

  const { id: next } = await h.engine.create({ flow_id: '뒤', trigger: { kind: 'board', flow_id: '앞' }, inputs: { file: '옛 파일', files: '옛 목록', campaign: '옛 행사' } }, '나');
  h.runner.create(runView(h.store.doc('앞')!), {}, '나', undefined, { agents: ['claude'] });
  // The board before it runs by hand, so nothing here knows when it is done but what comes after it.
  for (let tries = 0; !last(next) && tries < 100; tries++) await h.settle();
  await h.settle();
  decide('rejected', next); await h.settle();
  const inputs = { file: '새 파일', files: '새 목록', campaign: '새 행사' };
  await h.engine.update(next, { inputs });
  h.engine.runNow(next, last(next).id); await h.settle();
  assert.deepEqual(detail(next).run.inputs, inputs);
  assert.match(h.asked().at(-1)!, /모으기 결과/);
  // What was done once more can be done once more.
  decide('rejected', next); await h.settle();
  h.engine.runNow(next, last(next).id); await h.settle();
  assert.match(h.asked().at(-1)!, /모으기 결과/);
});

test('이어서 할 일은 실제로 하는 순서대로 보이고, 고른 답과 붙인 파일과 갈라진 길도 보인다', async (t) => {
  const h = await house(t, { 견적: [{ id: '확인', kind: 'approval' }, { id: '초안' }, { id: '표' }, { id: '과일', kind: 'note', body: '고르세요', answer: '사과', files: [{ id: 'a'.repeat(64), name: '목록.csv', type: 'text/csv', size: 3, reads: 'text' }] }] });
  const { id } = await h.engine.create({ flow_id: '견적', trigger: daily() }, '나'), gate = async () => (await h.engine.detail(id)).gates[0], shown = async () => (await gate()).then!.map(({ title, from }) => [title, ...from ?? []]);
  const draw = (...lines: [string, string][]) => { const doc = h.store.doc('견적')!; h.store.saveDoc({ ...doc, edges: lines.map(([source, target], i) => normalizeEdge({ id: 'l' + i, source, target, ...(source === '확인' && { when: 'approved' }) })) }); };
  const allow = async () => h.engine.allow(id, { node_id: '확인', hash: (await gate()).hash, allow: true }, checkAllow);
  draw(['확인', '초안'], ['초안', '표'], ['표', '과일']);
  assert.deepEqual(await shown(), [['초안'], ['표'], ['과일']]);
  assert.deepEqual([(await gate()).then![2].text, (await gate()).then![2].files], ['고르세요\n사과', ['목록.csv']]);
  await allow();
  draw(['확인', '표'], ['표', '초안'], ['초안', '과일']);
  assert.deepEqual([await shown(), (await gate()).state, (await gate()).changed], [[['표'], ['초안'], ['과일']], 'changed', ['단계를 잇는 선']]);
  h.edit('견적', '과일', { join: 'all' });
  draw(['확인', '초안'], ['확인', '표'], ['초안', '과일'], ['표', '과일']);
  assert.deepEqual([await shown(), (await gate()).then![2].all], [[['초안'], ['표', '확인'], ['과일', '초안', '표']], true]);
  await allow();
  h.edit('견적', '확인', { show: ['steps.초안.output.answer'] });
  assert.deepEqual([(await gate()).state, (await gate()).changed, (await gate()).show], ['changed', ['승인할 때 보여 줄 값'], ['steps.초안.output.answer']]);
  await allow();
  h.edit('견적', '과일', { files: [{ id: 'a'.repeat(64), name: '확정본.csv', type: 'text/csv', size: 3, reads: 'text' }] });
  assert.deepEqual([(await gate()).state, (await gate()).changed], ['changed', ['과일']]);
  await allow();
  // Only a no leads to 표, so nothing waits for it. Another way into it is one that is really gone.
  const doc = h.store.doc('견적')!, lines = [['확인', '초안', 'approved'], ['확인', '표', 'rejected'], ['초안', '과일'], ['표', '과일']].map(([source, target, when], i) => normalizeEdge({ id: 'm' + i, source, target, ...(when && { when }) }));
  h.store.saveDoc({ ...doc, edges: lines });
  assert.deepEqual([await shown(), (await gate()).then![1].all], [[['초안'], ['과일']], undefined]);
  await allow();
  h.store.saveDoc({ ...doc, edges: lines.slice(0, 3) });
  assert.equal((await gate()).state, 'allowed');
});

test('직접 하는 단계를 맡아 간 사람이 돌아오지 않으면 다시 알린다', async (t) => {
  const h = await house(t, { 전화: [{ id: '걸기', agent: 'manual', timeout_s: 60 }] });
  const { id } = await h.engine.create({ flow_id: '전화', trigger: daily() }, '나');
  h.clock('2026-12-30T08:00:00'); await h.settle();
  assert.equal(h.news.length, 1);
  assert.equal((await h.runner.next(h.past(id)[0].run_id!, '나') as { packet: StepPacket | null }).packet?.node_id, '걸기');
  await h.engine.look();
  assert.deepEqual([h.past(id)[0].state, h.quiet], ['running', [id]]);
  h.clock('2026-12-30T08:01:01'); await h.settle();
  assert.deepEqual([h.past(id)[0].state, h.news.map(({ body }) => body)], ['waiting', ['확인을 기다립니다 · ‘걸기’ 직접 하기', '확인을 기다립니다 · ‘걸기’ 직접 하기']]);
});

test('레거시 예약은 승인 대기와 재시작을 거쳐 처음 언어를 유지하고 다음 슬롯에서 변경한다', async t => {
  const h = await house(t, { 견적: [{ id: '읽기' }, { id: '확인', kind: 'approval' }, { id: '계속', kind: 'approval' }, { id: '정리' }] });
  const created = await h.engine.create({ flow_id: '견적', trigger: daily() }, '나');
  const { id } = created, legacy = h.store.automations.get(id)!;
  delete legacy.locale;
  h.store.automations.save(legacy);
  const gate = (await h.engine.detail(id)).gates.find(({ node_id }) => node_id === '계속')!;
  await h.engine.allow(id, { node_id: gate.node_id, hash: gate.hash, allow: true }, checkAllow);
  await h.reopen();
  assert.equal(h.store.automations.get(id)!.locale, undefined);
  await Promise.all([h.engine.update(id, { notify_done: true }), h.engine.look(), h.engine.look()]);
  assert.equal(h.store.automations.get(id)!.locale, undefined);

  h.clock('2026-12-30T08:00:00');
  await Promise.all([h.engine.look(), h.engine.look(), h.engine.look()]);
  await h.settle();
  const [waiting] = h.past(id);
  const before = h.runner.get(waiting.run_id!);
  assert.equal(before.run.locale, 'ko');
  assert.equal(waiting.state, 'waiting');
  assert.equal(h.past(id).length, 1);
  assert.equal(h.news.length, 1);
  const deadline = (await h.engine.detail(id)).automation.next_at;
  const gateHash = (await h.engine.detail(id)).gates[0].hash;
  const approval = before.approvals[0];
  await assert.rejects(h.engine.update(id, { locale: 'de' }), refused(400, /결과물 언어/));
  const updated = await h.engine.update(id, { locale: 'ja' });
  assert.deepEqual([updated.locale, updated.trigger, updated.zone, updated.armed_at, updated.next_at],
    ['ja', created.trigger, created.zone, created.armed_at, deadline]);
  assert.equal((await h.engine.detail(id)).gates[0].hash, gateHash);

  await h.reopen();
  await h.settle();
  const runner = h.here as unknown as { claim(id: string, actor: string, accepts: (node: FlowNode) => boolean): { value?: { packet: StepPacket } } };
  const claim = runner.claim.bind(runner), packets: StepPacket[] = [];
  t.mock.method(runner, 'claim', (...args: Parameters<typeof claim>) => {
    const result = claim(...args);
    if (result.value) packets.push(result.value.packet);
    return result;
  });
  const saved = (await h.engine.detail(id)).gates.find(({ node_id }) => node_id === '계속')!;
  assert.deepEqual([saved.state, saved.hash], ['allowed', gate.hash]);
  const after = h.runner.get(waiting.run_id!);
  assert.deepEqual([after.run.locale, after.approvals[0].status, after.approvals[0].args_hash], ['ko', 'pending', approval.args_hash]);
  assert.equal(h.news.length, 1);
  assert.equal(h.past(id).length, 1);
  await h.runner.decide(waiting.run_id!, approval.node_id, '나', 'approved', approval.args_hash, 1);
  await h.settle();
  assert.deepEqual([h.runner.get(waiting.run_id!).run.locale, h.runner.get(waiting.run_id!).run.status], ['ko', 'completed']);

  h.clock('2026-12-31T08:00:00');
  await h.settle();
  const [next] = h.past(id);
  assert.equal(h.runner.get(next.run_id!).run.locale, 'ja');
  assert.deepEqual(packets.map(({ run_id, locale }) => [run_id, locale]), [[waiting.run_id, 'ko'], [next.run_id, 'ja']]);
  assert.equal(h.past(id).length, 2);
});

test('폴더를 복사하는 동안 언어만 바꿔도 파일은 한 번만 처리하고 현재 예약 언어를 쓴다', async t => {
  const h = await house(t, { 비교: [{ id: '읽기' }] }), path = join(h.inbox, '원본 {0}.txt');
  const { id, armed_at } = await h.engine.create({ flow_id: '비교', trigger: { kind: 'folder', path: h.inbox }, locale: 'es' }, '나');
  writeFileSync(path, '합성 원문 {0}');
  await h.lies();
  const { files } = h, take = files.take.bind(files);
  t.mock.method(files, 'take', async (...given: Parameters<FileStore['take']>) => {
    const ref = await take(...given);
    await h.engine.update(id, { locale: 'fr' });
    return ref;
  }, { times: 1 });
  await Promise.all([h.engine.look(), h.engine.look(), h.engine.look()]);
  await h.settle();
  const [last] = h.past(id), run = h.runner.get(last.run_id!).run;
  assert.equal(h.past(id).length, 1);
  assert.equal((await h.engine.detail(id)).automation.armed_at, armed_at);
  assert.equal(run.locale, 'fr');
  assert.equal(run.inputs.original, realpathSync.native(path));
  assert.ok(h.asked()[0].includes('합성 원문 {0}'));
  await h.reopen();
  await h.settle();
  assert.equal(h.past(id).length, 1);
});

test('A19/20 schedule keeps permission, new inputs or source clear it, guest never passes', async t => {
  const h = await house(t, { board: [{ id: 'review', kind: 'approval' }, { id: 'send', kind: 'task', effects: 'external' }], source: [{ id: 'sum' }] });
  h.edit('board', 'send', { run: [h.send, 'sample'] });
  const { id } = await h.engine.create({ flow_id: 'board', trigger: daily() }, '나');
  const gate = async () => (await h.engine.detail(id)).gates.find(g => g.node_id === 'send')!;
  const allow = async () => h.engine.allow(id, { node_id: 'send', hash: (await gate()).hash, allow: true }, checkAllow);
  await allow();
  await h.engine.update(id, { trigger: daily('09:00') });
  assert.equal((await gate()).state, 'allowed');
  h.clock('2026-12-30T09:00:00'); await h.settle();
  const run = h.past(id)[0].run_id!, review = h.runner.get(run).approvals[0];
  const detail = await h.runner.decide(run, 'review', '손님', 'approved', review.args_hash, review.visit, false, undefined, true);
  assert.equal(detail.approvals.find(a => a.node_id === 'send')?.status, 'pending');
  await h.engine.update(id, { inputs: { name: 'changed' } });
  assert.equal((await gate()).state, 'ask');
  assert.deepEqual(h.engine.allowedOf(run), {});
  for (const trigger of [{ kind: 'board', flow_id: 'source' }, { kind: 'folder', path: h.inbox }, { kind: 'folder', path: h.work }]) {
    await allow();
    await h.engine.update(id, { trigger });
    assert.equal((await gate()).state, 'ask');
  }
  assert.deepEqual(h.sent(), []);
});

test('A19 changing inputs while a review waits revokes the following command', async t => {
  const h = await house(t, { board: [{ id: 'review', kind: 'approval' }, { id: 'send', kind: 'task', effects: 'external' }] });
  h.edit('board', 'send', { run: [h.send, 'sample'] });
  const { id } = await h.engine.create({ flow_id: 'board', trigger: daily() }, '나');
  const gate = (await h.engine.detail(id)).gates.find(g => g.node_id === 'send')!;
  await h.engine.allow(id, { node_id: 'send', hash: gate.hash, allow: true }, checkAllow);
  h.clock('2026-12-30T08:00:00'); await h.settle();
  const run = h.past(id)[0].run_id!, review = h.runner.get(run).approvals[0];
  await h.engine.update(id, { inputs: { name: 'changed' } });
  const detail = await h.runner.decide(run, 'review', '나', 'approved', review.args_hash, review.visit);
  assert.equal(detail.approvals.find(a => a.node_id === 'send')?.status, 'pending');
  assert.deepEqual(h.sent(), []);
});

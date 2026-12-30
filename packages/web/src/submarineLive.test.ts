import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { FlowDoc, Op, SubmarineContextRequest, SubmarineContextResult } from '@aflow/core';
import { previewDocument } from './diagram.ts';
import { createSubmarineApi } from './submarineApi.ts';
import { createSubmarineSession, type SubmarineView } from './submarineSession.ts';
import type { SubmarineVoice, VoiceEvents } from './submarineVoice.ts';

// Named at run time: the web package is not built with the server.
const server = '../../server/src/app.ts', people = '../../server/src/session.fixture.ts';

/** The real server and everything of the screen that is not drawn. Only the browser, the microphone and the pointer's travel are stand-ins. */
async function opened(t: { after: (end: () => Promise<void>) => void }, options: object = {}) {
  const { createApp } = await import(server), { ownerAt } = await import(people), dir = mkdtempSync(join(tmpdir(), 'submarine-')), none = join(dir, 'none');
  const app = createApp({ dataDir: dir, webDir: dir, cwd: dir, projectDir: dir, activityHome: dir, submarine: true, openCodexUrl: 'http://127.0.0.1:9', executables: { codex: none, claude: none, grok: none }, ...options });
  const base: string = await app.listen(0, '127.0.0.1');
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const mine: Record<string, string> = { ...await ownerAt(base), 'content-type': 'application/json' };
  const lost = new Set<string>();
  const send = (async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers), last = path.split('/').at(-1)!;
    for (const [key, value] of Object.entries(mine)) headers.set(key, value);
    const response = await fetch(base + path, { ...init, headers, keepalive: false });
    // The server did it, but its answer never arrives.
    if (lost.has(last)) throw new TypeError('lost');
    return response;
  }) as typeof fetch;
  const json = async (path: string, body?: unknown, headers: Record<string, string> = mine) => {
    const response = await fetch(base + '/api' + path, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const id: string = (await json('/flows', { title: '케이크 예약 흐름', mode: 'concept' })).body.doc.flow.id;
  const read = async (): Promise<FlowDoc> => (await json('/flows/' + id)).body.doc;
  const edit = (ops: Op[], headers?: Record<string, string>) => read().then((doc) => json('/flows/' + id + '/ops', { base_rev: doc.flow.rev, ops }, headers));
  let now = await read(), stop!: () => void, held = 'idle';
  assert.equal((await edit([{ op: 'node.add', node: { id: 'cake', kind: 'draft', title: '케이크 예약 받기', x: 0, y: 0 } }] as Op[])).status, 200);
  now = await read();
  let mic!: VoiceEvents, open = false;
  const spoken: SubmarineVoice = { view: () => ({ phase: open ? 'on' : 'off', muted: false, speaking: false, level: 0, partial: '' }), subscribe: () => () => {}, check: async () => ({ ready: true }), start: async () => { open = true; }, mute() {}, cancel() { open = false; }, dispose() {} };
  const session = createSubmarineSession({
    api: createSubmarineApi({ actor: '나', token: '', desktop: true }, 'window-1', send), voice: (events) => { mic = events; return spoken; }, refresh: async () => { now = await read(); return true; }, wait: () => Promise.resolve(),
    lock: { set: (phase) => { held = phase; return true; }, onStop: (fn) => { stop = () => fn('space', 0); return () => {}; } },
    board: () => ({ id, rev: now.flow.rev, ready: true, nodes: now.nodes.map(({ id, title, kind }) => ({ id, title, kind })), edges: now.edges.map(({ id, source, target }) => ({ id, source, target })), stored: now, shown: now }),
  });
  const until = (ok: (view: SubmarineView) => boolean) => new Promise<SubmarineView>((done, fail) => {
    const late = setTimeout(() => fail(new Error('기다리던 상태가 오지 않았습니다: ' + JSON.stringify(session.view()))), 4000);
    const look = () => { if (ok(session.view())) { clearTimeout(late); off(); done(session.view()); } };
    const off = session.subscribe(look);
    look();
  });
  /** Says it, looks at the preview, presses the button and reads the board anew. */
  const order = async (text: string) => {
    const before = (await read()).flow.rev;
    session.send(text);
    const shown = await until((view) => view.phase === 'confirm');
    assert.equal((await read()).flow.rev, before, 'nothing is saved before the button');
    session.confirm(session.view().proposal);
    await until((view) => view.phase === 'idle');
    now = await read();
    assert.equal(now.flow.rev, before + 1);
    return shown;
  };
  let utterance = 0;
  /** Says it bit by bit, as the recogniser hands it over. look: after every bit. */
  const speak = (text: string, look: (so: string) => void = () => {}) => {
    const heard = { utterance: ++utterance, words: [], startedAt: performance.now(), endedAt: performance.now() }, bits = text.split(' ');
    mic.onSpeechStart!(heard);
    bits.forEach((_, i) => { const so = bits.slice(0, i + 1).join(' '); mic.onPartial!({ ...heard, text: so, rev: i + 1, settled: 0 }); look(so); });
    mic.onSpeechEnd!(heard);
    mic.onHeard!({ ...heard, text });
  };
  return { session, speak, until, order, read, edit, json, id, lost, sync: async () => { now = await read(); return now; }, space: () => stop(), held: () => held };
}

test('the first demo reaches the real board, one confirmed edit at a time', async (t) => {
  const { session, order, sync, edit, until, read } = await opened(t);
  await session.start();
  assert.equal(session.view().on, true, session.view().say);
  await order('입금 확인 메모 추가해 줘');
  const memo = (await read()).nodes.find((node) => node.title === '입금 확인')!;
  assert.equal(memo.kind, 'note');
  session.select(memo.id);
  await order('이거 이름을 예약금 확인으로 바꿔 줘');
  assert.equal((await read()).nodes.find((node) => node.id === memo.id)?.title, '예약금 확인');
  await order('이거 뒤에 제작 일정 잡기 추가해 줘');
  let doc = await read();
  const made = doc.nodes.find((node) => node.title === '제작 일정 잡기')!;
  assert.deepEqual(doc.edges.map((edge) => [edge.source, edge.target]), [[memo.id, made.id]]);
  await order('케이크 예약 받기에서 예약금 확인으로 이어 줘');
  assert.ok((await read()).edges.some((edge) => edge.source === 'cake' && edge.target === memo.id));
  await order('방금 것 되돌려 줘');
  assert.equal((await read()).edges.length, 1);

  // The user writes something on the node the assistant made. Taking the node back would take that along.
  assert.equal((await edit([{ op: 'node.update', id: made.id, set: { body: '금요일 마감' } }])).status, 200);
  doc = await sync();
  session.send('방금 것 되돌려 줘');
  await until((view) => view.phase === 'idle' && view.tone === 'error');
  assert.equal((await read()).flow.rev, doc.flow.rev);
  assert.equal((await read()).nodes.find((node) => node.id === made.id)?.body, '금요일 마감');
});

test('spoken: the draft is on the board before the sentence ends, and the real one follows only from the button', async (t) => {
  const { session, speak, until, read, sync } = await opened(t);
  await session.start();
  const before = await read(), drafts: string[] = [];
  speak('케이크 예약 받기 뒤에 예약금 확인 추가해 줘', (so) => {
    const { shown, aim } = session.view();
    if (shown?.draft) { assert.deepEqual(previewDocument(before, shown.ops).doc.nodes.length, before.nodes.length + 1); drafts.push(so); }
    if (so.startsWith('케이크 예약 받기')) assert.equal(aim, 'cake', so);
  });
  assert.ok(drafts.length > 1 && drafts[0].length < 20, JSON.stringify(drafts));
  const card = await until((view) => view.phase === 'confirm');
  assert.equal(card.shown?.draft, undefined);
  assert.equal((await read()).flow.rev, before.flow.rev);
  // Corrected by voice while the card is there. The microphone was on all along.
  speak('아니 예약금 안내로');
  await until((view) => view.phase === 'confirm' && view.proposal?.id !== card.proposal?.id);
  assert.equal((await read()).flow.rev, before.flow.rev);
  session.confirm(session.view().proposal);
  await until((view) => view.phase === 'idle' && view.tone === 'done');
  const after = await sync();
  assert.deepEqual(after.nodes.slice(before.nodes.length).map((node) => node.title), ['예약금 안내']);
  // And a question about what is there now.
  speak('케이크 예약 받기 다음은 뭐야');
  assert.match(session.view().say, /예약금 안내/);
  assert.equal((await read()).flow.rev, after.flow.rev);
});

test('Space before the button leaves the real board as it was, and the next order works', async (t) => {
  const { session, order, read, space, until, held } = await opened(t);
  await session.start();
  const before = (await read()).flow.rev;
  session.send('입금 확인 메모 추가해 줘');
  space();
  assert.equal(held(), 'idle');
  await new Promise((done) => setTimeout(done, 80));
  assert.equal(session.view().phase, 'idle');
  session.send('입금 확인 메모 추가해 줘');
  await until((view) => view.phase === 'confirm');
  space();
  session.confirm(session.view().proposal);
  await new Promise((done) => setTimeout(done, 80));
  assert.equal((await read()).flow.rev, before);
  await order('입금 확인 메모 추가해 줘');
});

test('stopped right after the button, the board and the words agree', async (t) => {
  const { session, read, space, until, sync } = await opened(t);
  await session.start();
  for (const gap of [0, 0, 1, 2, 4, 8, 20]) {
    const before = (await sync()).nodes.length;
    session.send('입금 확인 메모 추가해 줘');
    await until((view) => view.phase === 'confirm');
    session.confirm(session.view().proposal);
    if (gap) await new Promise((done) => setTimeout(done, gap));
    space();
    const { say } = await until((view) => view.phase === 'idle' && /저장하지 않았|저장되지 않았|이미 저장|저장했습니다/.test(view.say));
    const added = (await read()).nodes.length - before;
    assert.equal(added, /않았/.test(say) ? 0 : 1, gap + 'ms: ' + say);
  }
});

test('a save whose answer got lost is told as saved, whether it is cancelled or stopped, and is not made twice', async (t) => {
  const { session, read, sync, space, until, lost } = await opened(t);
  await session.start();
  for (const [i, leave] of [() => session.cancel(session.view().proposal!), space, () => session.cancel(session.view().proposal!), space].entries()) {
    const before = (await sync()).nodes.length;
    session.send('입금 확인 메모 추가해 줘');
    await until((view) => view.phase === 'confirm');
    lost.add('confirm');
    // In the second round the stop is lost as well, and only the board can tell.
    if (i > 1) lost.add('interrupt');
    session.confirm(session.view().proposal);
    await until((view) => view.phase === 'saving');
    await until((view) => view.phase === 'confirm');
    leave();
    const { say } = await until((view) => view.phase === 'idle' && /이미 저장/.test(view.say));
    lost.clear();
    assert.equal((await read()).nodes.length, before + 1, say);
  }
});

test('other programs may not write while it is on, and may again once it is off', async (t) => {
  const { session, edit, until } = await opened(t);
  const program = { 'content-type': 'application/json', 'x-actor': 'codex' }, ops: Op[] = [{ op: 'node.update', id: 'cake', set: { body: '다른 프로그램' } }];
  await session.start();
  assert.notEqual((await edit(ops, program)).status, 200);
  session.leave();
  await until((view) => !view.on);
  await new Promise((done) => setTimeout(done, 80));
  assert.equal((await edit(ops, program)).status, 200);
});

test('the talk with Luna goes through the server with the board of now, and only the button saves', async (t) => {
  const asked: SubmarineContextRequest[] = [];
  const { session, until, read, sync } = await opened(t, { submarineLuna: true, submarineDialogue: false, submarineReason: async ({ request }: { request: SubmarineContextRequest }): Promise<SubmarineContextResult> => {
    asked.push(request);
    const by = { model: 'gpt-6-luna', elapsedMs: 5, focus: ['cake'] };
    return asked.length === 1 ? { ...by, kind: 'answer', text: '1. 입금 확인\n2. 픽업 안내' } : { ...by, kind: 'propose', text: '픽업 안내를 넣습니다.', command: { type: 'add', kind: 'draft', title: '픽업 안내', after: 'cake' } };
  } });
  await session.start();
  await until((view) => view.luna?.on === false);
  session.send('어떤 단계가 빠졌어?');
  assert.equal(asked.length, 0, 'not before the user agreed');
  session.luna(true);
  session.send('어떤 단계가 빠졌어?');
  await until((view) => view.say.includes('2. 픽업 안내'));
  const { rev } = (await read()).flow;
  session.send('그럼 두 번째를 아까 말한 것 뒤에 넣자');
  await until((view) => view.phase === 'confirm');
  assert.deepEqual([asked[1].rev, asked[1].history.length], [rev, 2]);
  assert.equal((await read()).flow.rev, rev, 'nothing is saved by the answer');
  session.confirm(session.view().proposal);
  await until((view) => view.phase === 'idle');
  const doc = await sync(), made = doc.nodes.find((node) => node.title === '픽업 안내');
  assert.ok(made && doc.edges.some((edge) => edge.source === 'cake' && edge.target === made.id));
  assert.equal(doc.flow.rev, rev + 1);
});

test('a node is put into a line of the real board, and taken out again as one step', async (t) => {
  const { session, order, sync, edit, read } = await opened(t);
  const line = (id: string, source: string, target: string, label = '') => ({ op: 'edge.add', edge: { id, source, target, label } });
  await edit([...[['stock', '재고 확인', 400], ['tell', '픽업 안내', 800], ['other', '예약 변경', 400]].map(([id, title, x], i) => ({ op: 'node.add', node: { id, kind: 'draft', title, x, y: i === 2 ? 300 : 0 } })),
    line('e1', 'cake', 'stock', '당일'), line('e2', 'stock', 'tell'), line('e3', 'other', 'stock')] as Op[]);
  await sync();
  await session.start();
  const shown = await order('케이크 예약 받기와 재고 확인 사이에 입금 확인 넣어 줘');
  assert.deepEqual(shown.proposal?.ways, ['케이크 예약 받기 → 입금 확인 → 재고 확인']);
  let doc = await read();
  const made = doc.nodes.find((node) => node.title === '입금 확인')!, ways = (now: FlowDoc) => now.edges.map(({ id, source, target, label }) => [id, source, target, label]);
  assert.deepEqual(ways(doc).slice(0, 3), [['e1', 'cake', made.id, '당일'], ['e2', 'stock', 'tell', ''], ['e3', 'other', 'stock', '']]);
  assert.deepEqual(ways(doc).slice(3).map((way) => way.slice(1, 3)), [[made.id, 'stock']]);
  // What comes after the only next step is put before it. After the last step it is added.
  await order('재고 확인 다음에 포장하기 넣어 줘');
  await order('픽업 안내 다음에 후기 요청 이어 붙여 줘');
  doc = await sync();
  const id = (title: string) => doc.nodes.find((node) => node.title === title)!.id, joined = (a: string, b: string) => doc.edges.some((edge) => edge.source === id(a) && edge.target === id(b));
  assert.deepEqual([joined('재고 확인', '포장하기'), joined('포장하기', '픽업 안내'), joined('재고 확인', '픽업 안내'), joined('픽업 안내', '후기 요청')], [true, true, false, true]);
  await order('방금 것 되돌려 줘');
  assert.equal((await sync()).nodes.some((node) => node.title === '후기 요청'), false);
});

test('a node without a name is asked for one, and a line that changed or a stop leaves the board as it was', async (t) => {
  const { session, until, sync, edit, read, space } = await opened(t);
  await edit([{ op: 'node.add', node: { id: 'stock', kind: 'draft', title: '재고 확인', x: 400, y: 0 } }, { op: 'edge.add', edge: { id: 'e1', source: 'cake', target: 'stock' } }] as Op[]);
  const { rev } = (await sync()).flow;
  await session.start();
  session.send('케이크 예약 받기와 재고 확인 사이에 하나 넣어 줘');
  await until((view) => view.phase === 'ask');
  assert.match(session.view().say, /이름/);
  assert.equal(session.view().proposal, undefined, 'no card without a name');
  session.send('입금 확인');
  await until((view) => view.phase === 'confirm');
  assert.match(session.view().proposal!.ways[0], /케이크 예약 받기 → 입금 확인 → 재고 확인/);
  space();
  assert.equal(session.view().phase, 'idle');
  await sync();
  session.send('케이크 예약 받기 다음에 입금 확인 넣어 줘');
  await until((view) => view.phase === 'confirm');
  assert.equal((await read()).flow.rev, rev, 'nothing was saved by asking, showing or stopping');
  // The very line gets another name while the card is there.
  assert.equal((await edit([{ op: 'edge.update', id: 'e1', set: { label: '당일' } }] as Op[])).status, 200);
  session.confirm(session.view().proposal);
  await until((view) => view.phase === 'idle');
  assert.equal(session.view().tone, 'error');
  const doc = await sync();
  assert.deepEqual([doc.flow.rev, doc.edges.map(({ id, source, target, label }) => [id, source, target, label])], [rev + 1, [['e1', 'cake', 'stock', '당일']]]);
  session.changed();
  session.send('케이크 예약 받기 다음에 입금 확인 넣어 줘');
  await until((view) => view.phase === 'confirm');
  session.confirm(session.view().proposal);
  await until((view) => view.phase === 'idle');
  assert.equal((await sync()).edges.length, 2, 'asked again, it works on the board of now');
});

test('several steps are one card, one save and one step back on the real board', async (t) => {
  let answer: Partial<SubmarineContextResult> = {};
  const { session, until, sync, edit, read, space } = await opened(t, { submarineLuna: true, submarineDialogue: false, submarineReason: async () => ({ kind: 'propose', text: '함께 바꿉니다.', focus: [], model: 'gpt-6-luna', elapsedMs: 5, ...answer }) as SubmarineContextResult });
  await edit([...[['stock', '재고 확인', 400], ['tell', '픽업 안내', 800]].map(([id, title, x]) => ({ op: 'node.add', node: { id, kind: 'draft', title, x, y: 0 } })),
    { op: 'edge.add', edge: { id: 'e1', source: 'cake', target: 'stock', label: '당일' } }, { op: 'edge.add', edge: { id: 'e2', source: 'stock', target: 'tell' } }] as Op[]);
  const first = await sync(), rev = first.flow.rev;
  const shape = (doc: FlowDoc) => ({ nodes: doc.nodes.map(({ id, title }) => [id, title]).sort(), edges: doc.edges.map(({ id, source, target, label }) => [id, source, target, label]).sort() });
  await session.start();
  await until((view) => !!view.luna);
  session.luna(true);
  const ask = async (steps: object[], phase: string) => { answer = { command: { type: 'plan', steps } as never }; session.send('아까 말한 것들을 순서대로 다 반영해 줘'); return until((view) => !view.luna?.thinking && view.phase === phase); };
  const two = [{ type: 'insert', edge: 'e1', source: 'cake', target: 'stock', kind: 'draft', title: '입금 확인' }, { type: 'insert', edge: '$1', source: '$1', target: 'stock', kind: 'draft', title: '영수증 발행' }];

  // The third step names a node that is not there: nothing of the other two is shown or saved.
  await ask([...two, { type: 'rename', id: 'gone', title: '없음' }], 'idle');
  assert.equal(session.view().proposal, undefined);
  const card = (await ask([...two, { type: 'add', kind: 'draft', title: '후기 요청', after: 'tell' }, { type: 'rename', id: 'tell', title: '수령 안내' }], 'confirm')).proposal!;
  assert.equal(card.steps?.length, 4);
  assert.deepEqual(card.ways, ['케이크 예약 받기 → 입금 확인 → 영수증 발행 → 재고 확인', '수령 안내 → 후기 요청']);
  assert.equal((await read()).flow.rev, rev, 'only shown');
  space();
  session.confirm(card);
  assert.deepEqual(shape(await sync()), shape(first), 'stopped, so nothing is saved');

  await ask([...two, { type: 'add', kind: 'draft', title: '후기 요청', after: 'tell' }, { type: 'rename', id: 'tell', title: '수령 안내' }], 'confirm');
  session.confirm(session.view().proposal);
  await until((view) => view.phase === 'idle');
  const doc = await sync(), id = (title: string) => doc.nodes.find((node) => node.title === title)!.id;
  assert.equal(doc.flow.rev, rev + 1, 'saved once');
  assert.deepEqual(doc.edges.find((edge) => edge.id === 'e1'), { ...first.edges.find((edge) => edge.id === 'e1')!, target: id('입금 확인') });
  const joined = doc.edges.map((edge) => edge.source + '>' + edge.target);
  for (const way of [[id('입금 확인'), id('영수증 발행')], [id('영수증 발행'), 'stock'], ['stock', 'tell'], ['tell', id('후기 요청')]]) assert.ok(joined.includes(way.join('>')), way.join('>'));
  assert.equal(doc.nodes.find((node) => node.id === 'tell')?.title, '수령 안내');
  session.changed();
  session.send('방금 것 되돌려 줘');
  await until((view) => view.phase === 'confirm');
  session.confirm(session.view().proposal);
  await until((view) => view.phase === 'idle');
  assert.deepEqual(shape(await sync()), shape(first), 'one step back takes all of it');
});

import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as tick } from 'node:timers/promises';
import test, { type TestContext } from 'node:test';
import type { AssistantMessage, FlowDoc, TalkEvent } from '@aflow/core';
import { anthropic, claude, ended, MODEL, real, said, type Asked, type Reply } from './submarine-claude.fixture.ts';
import type { ClaudeOptions } from './submarine-claude-line.ts';
import type { TalkMost } from './submarine-talk.ts';
import { folded, proposed, talkApp } from './submarine-talk.fixture.ts';

const INSERT = { ops: [{ op: 'edge.delete', from: 'n1', to: 'n2' }, { op: 'node.add', id: 'new1', title: '물 빠짐 확인' }, { op: 'edge.add', from: 'n1', to: 'new1' }, { op: 'edge.add', from: 'new1', to: 'n2' }] };
type Answer = (reply: Reply, words: string, asked: Asked) => unknown;
const plainly: Answer = (reply) => reply.begin().say('네').end();
/** What went up last, with all that came along. It is no words of the person when a tool has answered. */
const latest = ({ body }: Asked): string => { const { content } = body.messages.findLast(({ role }: { role: string }) => role === 'user'); return typeof content === 'string' ? content : content.map((one: any) => one.text ?? '').join('\n'); };
/** What the person said last, whatever a tool has answered since. */
const wordsIn = ({ text }: Asked) => /.*<말>(.*?)<\/말>/s.exec(text)![1];
const times = (text: string, part: string) => text.split(part).length - 1;

/** The whole of Submarine on made-up boards, with a real Claude Code that only reaches a stand-in for Anthropic. */
async function fixture(t: TestContext, { most, docs, key = 'synthetic-key', executable }: { most?: TalkMost; docs?: FlowDoc[]; key?: string; executable?: string } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'claude-talk-test-')), asked: Asked[] = [], started = join(home, 'started'), wrapped = join(home, 'claude.sh'), codex = join(home, 'codex.sh');
  let answer = plainly, strange = 0;
  const { url } = await anthropic(t, asked, (reply, one) => answer(reply, wordsIn(one), one));
  const openCodex = createServer((_, response) => { strange += 1; response.writeHead(500).end(); });
  await new Promise<void>((done) => openCodex.listen(0, '127.0.0.1', done));
  writeFileSync(started, '');
  writeFileSync(wrapped, '#!/bin/sh\necho $$ >> "' + started + '"\nexec "' + claude + '" "$@"\n');
  writeFileSync(codex, '#!/bin/sh\ntouch "' + join(home, 'codex-ran') + '"\nexit 1\n');
  for (const one of [wrapped, codex]) chmodSync(one, 0o755);
  const submarineClaude: ClaudeOptions = { executable: executable ?? wrapped, home, configDir: join(home, 'login'), fake: { url, key } };
  const app = await talkApp(t, { model: 'anthropic/' + MODEL, ...(docs && { docs }), submarineTalk: true, submarineLuna: true, submarineTalkMost: most, submarineClaude, luna: { executable: codex, codexHome: home, proxyUrl: 'http://127.0.0.1:' + (openCodex.address() as { port: number }).port + '/v1' } });
  const pids = () => readFileSync(started, 'utf8').split('\n').filter(Boolean).map(Number);
  const until = async (what: () => unknown, ms = 8000) => { for (const from = Date.now(); !await what();) { if (Date.now() - from > ms) assert.fail('기다리던 일이 없었다: ' + what); await tick(5); } };
  t.after(async () => {
    openCodex.closeAllConnections(); openCodex.close();
    // Nothing ever goes the other way, whatever fails, and no program outlives the server.
    assert.deepEqual([strange, existsSync(join(home, 'codex-ran'))], [0, false]);
    await until(() => pids().every(ended));
    rmSync(home, { recursive: true, force: true });
  });
  return Object.assign(app, {
    asked, pids, until, answers: (next: Answer) => { answer = next; },
    still: async (count = asked.length) => { await tick(600); assert.equal(asked.length, count, '뒤 요청이 나갔다'); },
    messages: async () => (await app.send('f_shop/assistant')).json.messages as AssistantMessage[],
    confirm: (seat: object, { proposal_id, digest }: { proposal_id: string; digest: string }) => app.send('f_shop/submarine/confirm', { ...seat, proposal_id, digest }),
    fold: () => app.edit({ op: 'node.update', id: 'g', set: { collapsed: true } }),
  });
}
const types = (events: TalkEvent[]) => events.map(({ type }) => type).filter((type, i, all) => type !== 'delta' || all[i - 1] !== 'delta');
const failure = (events: TalkEvent[]) => { const last = events.at(-1)!; return last.type === 'error' ? last.message : ''; };
const FOLDED = /접힌 곳이 생겨/, SECRET = /속제목|속선|비밀/;

test('동의한 뒤에만 Claude Code를 띄우고, 여러 말이 한 프로그램의 한 대화로 이어진다', real, async (t) => {
  const f = await fixture(t), seat = await f.start();
  assert.equal((await f.say(seat, '안녕')).json.code, 'consent');
  assert.equal((await f.agree(seat, { consent: 5 })).json.code, 'consent', 'agreed to when it still went over OpenCodex');
  assert.equal(f.pids().length, 0);
  assert.deepEqual((await f.agree(seat)).json, { model: 'anthropic/' + MODEL, name: 'Claude Sonnet 5.6', vendor: 'Anthropic' });
  assert.deepEqual([f.pids().length, f.asked.length], [1, 0], 'ready before the first words, and nothing was sent');
  assert.deepEqual(await f.say(seat, '이 흐름이 뭐야').then(({ events }) => events), [{ type: 'heard', turn: 1 }, { type: 'delta', text: '네', turn: 1 }, { type: 'done', turn: 1 }]);
  await f.say(seat, '그 다음은');
  const [one, two] = f.asked;
  assert.match(latest(one), /<보드>[\s\S]*n1\[화분 고르기\] {3}n2\[흙 담기\][\s\S]*<말>이 흐름이 뭐야<\/말>$/);
  assert.equal(latest(two), '<말>그 다음은</말>');
  assert.match(one.body.system.at(-1).text, /^너는 앤트힐의 서브마린이다\.[\s\S]*답하는 중에 새 말이 오면 앞 답은 거기서 끊긴다/);
  assert.deepEqual([f.pids().length, f.asked.length], [1, 2]);
});

test('모델은 이번 말보다 먼저 떠 있던 제안만 확정을 청할 수 있고, 제가 막 띄운 것은 안 된다', real, async (t) => {
  const f = await fixture(t), seat = await f.start();
  f.answers(async (reply, words, { text }) => {
    reply.begin();
    const used = times(text.slice(text.lastIndexOf('<말>')), '"tool_result"');
    if (words === '넣고 바로 저장까지' && used < 2) await reply.call(used ? 'mcp__board__confirm' : 'mcp__board__propose', used ? {} : INSERT);
    else if (words === '좋네 그걸로 가자' && !used) await reply.call('mcp__board__confirm');
    else return reply.say('네').end();
    reply.end('tool_use');
  });
  await f.agree(seat);
  const first = await f.say(seat, '넣고 바로 저장까지'), [card] = proposed(first.events);
  assert.deepEqual(types(first.events), ['heard', 'working', 'proposal', 'delta', 'done']);
  assert.match(f.asked.at(-1)!.text, /이번 말보다 먼저/);
  const { events } = await f.say(seat, '좋네 그걸로 가자', { card: card.proposal_id });
  assert.deepEqual(events.filter(({ type }) => type === 'confirm'), [{ type: 'confirm', proposal_id: card.proposal_id, turn: 2 }]);
  assert.equal((await f.doc()).flow.rev, 0);
  assert.equal((await f.confirm(seat, card)).status, 200);
});

test('제안은 화면의 확정으로만 저장되고, 결과는 다음 말에 알린다', real, async (t) => {
  const f = await fixture(t), seat = await f.start();
  f.answers(async (reply, words, { text }) => {
    reply.begin();
    if (words !== '넣어 줘' || text.includes('tool_result')) return reply.say('띄웠어요').end();
    await reply.call('mcp__board__propose', INSERT); reply.end('tool_use');
  });
  await f.agree(seat);
  const { events } = await f.say(seat, '넣어 줘'), [card] = proposed(events);
  assert.deepEqual(types(events), ['heard', 'working', 'proposal', 'delta', 'done']);
  assert.match(f.asked[1].text, /제안이 보드에 떴다[\s\S]*새 노드\[물 빠짐 확인 \*제안\]/);
  assert.equal((await f.doc()).flow.rev, 0);
  assert.equal((await f.confirm(seat, card)).status, 200);
  assert.equal((await f.doc()).nodes.length, 4);
  await f.say(seat, '고마워');
  assert.match(latest(f.asked[2]), /물 빠짐 확인[\s\S]*<그사이>\n- 사람이 제안을 확정해 보드에 저장했다/);
  const back = await f.send('f_shop/submarine/propose', { ...seat, request_id: 'u', base_rev: 1, command: { type: 'undo' } });
  assert.equal((await f.confirm(seat, back.json)).status, 200);
  assert.equal((await f.doc()).nodes.length, 3);
});

test('글을 쓰는 중에 끼어들면 앞 답을 끊고 같은 대화에서 바로 새 말에 답한다', real, async (t) => {
  const f = await fixture(t), seat = await f.start();
  f.answers(async (reply, words) => { if (words !== '첫 말') return reply.begin().say('둘 다 할게요').end(); reply.begin().open().write('첫 답의 앞'); await tick(5000); reply.write(' 늦은 뒤').shut().end(); });
  await f.agree(seat);
  let second: ReturnType<typeof f.say> | undefined, at = 0;
  const first = await f.say(seat, '첫 말', { on: (event) => { if (event.type === 'delta') { at = Date.now(); second ??= f.say(seat, '덧붙인 말'); } } }), next = await second!;
  assert.ok(Date.now() - at < 2500, '앞 답이 끝나기를 기다렸다');
  assert.deepEqual(first.events, [{ type: 'heard', turn: 1 }, { type: 'delta', text: '첫 답의 앞', turn: 1 }, { type: 'done', continued: true, turn: 1 }]);
  assert.deepEqual(next.events, [{ type: 'heard', turn: 2 }, { type: 'delta', text: '둘 다 할게요', turn: 2 }, { type: 'done', turn: 2 }]);
  assert.deepEqual([f.asked.length, f.asked[0].cut, f.pids().length], [2, true, 1]);
  const told = said(f.asked[1]);
  assert.ok(told[0].endsWith('<말>첫 말</말>') && told[1] === 'assistant:첫 답의 앞' && told.at(-1)!.endsWith('<말>덧붙인 말</말>'), JSON.stringify(told));
  for (const part of ['첫 말', '첫 답의 앞', '덧붙인 말', '<보드>']) assert.equal(times(f.asked[1].text, part), 1, part);
  assert.deepEqual((await f.messages()).map(({ role, body, status }) => [role, body, status]), [['user', '첫 말', 'done'], ['assistant', '첫 답의 앞', 'canceled'], ['user', '덧붙인 말', 'done'], ['assistant', '둘 다 할게요', 'done']]);
  // The next connection knows it as well, and each of it once.
  await f.send('f_shop/submarine/talk/close', seat);
  await f.agree(seat);
  await f.say(seat, '다시 켜고');
  for (const part of ['첫 말', '첫 답의 앞', '덧붙인 말', '둘 다 할게요']) assert.equal(times(f.asked[2].text, part), 1, part);
});

for (const [name, when] of [['제안이 막 떴을 때', 'proposal'], ['도구 답을 읽은 모델이 답하려 할 때', 'asked'], ['도구 값을 쓰는 중에', 'using']] as const) test(name + ' 끼어들어도 제안은 한 번만 보이고 그대로 남으며, 모델도 그것을 안다', real, async (t) => {
  const f = await fixture(t), seat = await f.start();
  let using = () => {};
  f.answers(async (reply, words, { text }) => {
    if (words !== '넣어 줘') return reply.begin().say('네').end();
    if (text.includes('tool_result')) { await tick(5000); return reply.begin().say('늦은 답').end(); }
    reply.begin().say('볼게요.');
    const calling = reply.call('mcp__board__propose', INSERT);
    using();
    await calling; reply.end('tool_use');
  });
  await f.agree(seat);
  let second: ReturnType<typeof f.say> | undefined;
  const cut = () => { second ??= f.say(seat, '그리고 이름도 봐 줘'); };
  if (when === 'using') using = () => setTimeout(cut, 20);
  const saying = f.say(seat, '넣어 줘', { on: (event) => { if (when === 'proposal' && event.type === 'proposal') cut(); } });
  if (when === 'asked') { await f.until(() => f.asked.length === 2); cut(); }
  const first = await saying, next = await second!, cards = proposed([...first.events, ...next.events]);
  assert.deepEqual([first.events.at(-1), next.said, next.events.at(-1)!.type], [{ type: 'done', continued: true, turn: 1 }, '네', 'done']);
  assert.equal(types(next.events).join(), 'heard,delta,done', 'what is up already is not shown again, nor taken down');
  assert.equal(f.pids().length, 1);
  const { text } = f.asked.at(-1)!;
  assert.equal(times(text, '<말>넣어 줘'), 1);
  assert.equal(times(text, '늦은 답'), 0);
  if (when === 'using') return assert.deepEqual([cards.length, times(text, '떠 있는 제안>')], [0, 0]);
  assert.equal(cards.length, 1);
  assert.match(latest(f.asked.at(-1)!), /<떠 있는 제안>[\s\S]*물 빠짐 확인 \*제안[\s\S]*마지막 도구 결과가 너에게 닿지 않았을 수 있다/);
  assert.equal((await f.confirm(seat, cards[0])).status, 200);
  await f.say(seat, '고마워');
  assert.doesNotMatch(latest(f.asked.at(-1)!), /떠 있는 제안|닿지 않았을/, 'told only once');
});

test('말을 넘기는 사이에 끼어들어도 어느 말도 잃거나 두 번 묻지 않는다', real, async (t) => {
  const f = await fixture(t, { most: { heard: 1e6 } }), seat = await f.start();
  f.answers(async (reply, words) => { reply.begin().open(); if (words.startsWith('앞')) await tick(400); if (!reply.response.destroyed) reply.write('답').shut().end(); });
  await f.agree(seat);
  for (let n = 0; n < 40; n++) {
    const first = f.say(seat, '앞말' + n + '.');
    if (n % 4) await tick(n * 1.5);
    const [one, two] = await Promise.all([first, f.say(seat, '뒷말' + n + '.')]);
    // The two may also get here the other way round.
    const [, late] = f.asked.at(-1)!.text.lastIndexOf('앞말' + n + '.') > f.asked.at(-1)!.text.lastIndexOf('뒷말' + n + '.') ? [two, one] : [one, two];
    assert.deepEqual([one.events.at(-1)!.type, two.events.at(-1)!.type, 'continued' in late.events.at(-1)!], ['done', 'done', false]);
    for (const part of ['앞말', '뒷말']) assert.equal(times(f.asked.at(-1)!.text, '<말>' + part + n + '.</말>'), 1, part + n);
  }
  assert.equal(f.pids().length, 1);
});

test('끊긴 read로 읽은 글은 읽은 것으로 치지 않고 다시 보낸다', real, async (t) => {
  const f = await fixture(t), seat = await f.start();
  f.answers(async (reply, words, { text }) => {
    if (words !== '읽어 줘') return reply.begin().say('네').end();
    if (text.includes('tool_result')) return void await tick(5000);
    reply.begin(); await reply.call('mcp__board__read', { nodes: ['n1'] }); reply.end('tool_use');
  });
  await f.agree(seat);
  await f.say(seat, '안녕');
  const first = f.say(seat, '읽어 줘');
  await f.until(() => f.asked.length === 3);
  await f.say(seat, '새 말');
  assert.equal((await first).events.at(-1)!.type, 'done');
  assert.match(latest(f.asked.at(-1)!), /<보드>[\s\S]*<본문>[\s\S]*비공개 본문 pick/);
  await f.say(seat, '또');
  assert.equal(latest(f.asked.at(-1)!), '<말>또</말>');
});

test('중지하면 답과 제안이 함께 멈추고, 다음 말은 같은 프로그램에서 답한다', real, async (t) => {
  const f = await fixture(t), seat = await f.start();
  f.answers(async (reply, words, { text }) => {
    if (words !== '넣어 줘') return reply.begin().say('네').end();
    reply.begin();
    if (text.includes('tool_result')) { reply.open().write('띄'); await tick(5000); return reply.write('늦은 말').shut().end(); }
    await reply.call('mcp__board__propose', INSERT); reply.end('tool_use');
  });
  await f.agree(seat);
  let stop: ReturnType<typeof f.send> | undefined;
  const { events, said: answer } = await f.say(seat, '넣어 줘', { on: (event) => { if (event.type === 'delta') stop ??= f.send('f_shop/submarine/interrupt', seat); } }), [card] = proposed(events);
  const epoch = (await stop!).json.epoch;
  assert.deepEqual([answer, events.at(-1)?.type === 'error' && (events.at(-1) as { code: string }).code], ['띄', 'stale_epoch']);
  assert.equal((await f.confirm({ ...seat, epoch }, card)).json.code, 'stale_proposal');
  await f.still(2);
  assert.equal((await f.say({ ...seat, epoch }, '이어서')).said, '네');
  assert.match(latest(f.asked[2]), /사람이 하던 일을 멈췄다\. 떠 있던 제안도 내려갔다\./);
  assert.deepEqual([f.pids().length, f.asked[1].cut], [1, true]);
});

for (const [name, when, wait = 0] of [['답하는 중에', 'delta'], ['도구가 도는 중에', 'proposal'], ...[0, 2, 4, 8, 30].map((ms) => ['끼어든 말을 넘긴 지 ' + ms + 'ms 만에', 'cut', ms] as const), ['줄 선 말이 있을 때', 'queue', 1]] as const) test(name + ' 접히면 그 자리에서 끝나고, 어느 말도 다시 나가지 않으며, 새 프로그램은 앞의 것을 모른다', real, async (t) => {
  const f = await fixture(t, { docs: [folded(false)] }), seat = await f.start();
  f.answers(async (reply, words, { text }) => {
    if (!words.startsWith('비밀')) return reply.begin().say('네').end();
    if (text.includes('tool_result')) return void await tick(5000);
    reply.begin();
    if (when === 'proposal') { await reply.call('mcp__board__propose', INSERT); return reply.end('tool_use'); }
    reply.open().write('비밀 답'); await tick(5000); reply.shut().end();
  });
  await f.agree(seat);
  const [old] = f.pids(), rest: ReturnType<typeof f.say>[] = [];
  let folding: Promise<void> | undefined;
  const fold = () => { folding ??= f.fold(); };
  const first = await f.say(seat, '비밀 첫 말', { on: (event) => {
    if (when === 'delta' && event.type === 'delta' || when === 'proposal' && event.type === 'proposal') fold();
    if (event.type !== 'delta' || when !== 'cut' && when !== 'queue') return;
    rest.push(f.say(seat, '비밀 둘째 말', { rev: 0 }));
    if (when === 'queue') rest.push(f.say(seat, '비밀 셋째 말', { rev: 0 }));
    setTimeout(fold, wait);
  } });
  await f.until(() => !!folding);
  await folding;
  const all = [first, ...await Promise.all(rest)];
  assert.ok(all.some(({ events }) => FOLDED.test(failure(events))), JSON.stringify(all.map(({ events }) => events)));
  await f.until(() => ended(old));
  await tick(600);
  // What the old program had been given before the fold may have been on its way. Nothing is asked again, and nothing by the new one.
  const sent = f.asked.map(said);
  assert.ok(sent.length <= (when === 'delta' ? 1 : 2) && sent.every(([one]) => one.includes('비밀 첫 말')) && f.asked.every(({ cut, done }) => cut || done), JSON.stringify(sent));
  assert.equal((await f.say(seat, '이제 뭐 하지', { rev: 1 })).said, '네');
  const last = f.asked.at(-1)!;
  assert.doesNotMatch(last.text, SECRET);
  assert.match(latest(last), /<그사이>\n- 앞에서 나눈 대화 일부를 넘겨받지 않았다\.[\s\S]*<말>이제 뭐 하지<\/말>$/);
  assert.deepEqual(said(last).length, 1);
  assert.equal(f.pids().length, 2);
});

test('알림 없이 저장된 경계도 말이나 도구 답을 넘기기 직전에 알아본다', real, async (t) => {
  const f = await fixture(t), seat = await f.start();
  const moved = () => { const db = new DatabaseSync(join(f.dir, 'aflow.db')); try { db.exec('PRAGMA busy_timeout = 2000'); assert.equal(db.prepare("UPDATE fold_boundaries SET n = n + 1 WHERE flow_id = 'f_shop'").run().changes, 1); } finally { db.close(); } };
  f.answers(async (reply, words) => {
    if (!words.startsWith('비밀')) return reply.begin().say('네').end();
    reply.begin(); if (words === '비밀 도구') moved(); await reply.call('mcp__board__read', { nodes: ['n1'] }); reply.end('tool_use');
  });
  await f.agree(seat);
  assert.match(failure((await f.say(seat, '비밀 도구')).events), FOLDED);
  await f.still(1);
  await f.say(seat, '앞선 이야기');
  moved();
  assert.equal((await f.say(seat, '새로')).said, '네');
  assert.equal(f.asked.length, 3);
  assert.doesNotMatch(said(f.asked[2]).join(), /비밀|앞선 이야기/);
});

test('동의 철회, 다른 보드, 서버 종료는 프로그램을 끝내고, 하던 말과 제안은 다음 대화로 넘어가지 않는다', real, async (t) => {
  const f = await fixture(t), end = async (act: () => Promise<unknown>, seat: Awaited<ReturnType<typeof f.start>>) => {
    const sent = f.asked.length, pid = f.pids().at(-1)!, cut = f.say(seat, '말하는 중').catch(() => ({ events: [{ type: 'error', message: '' }] as TalkEvent[] }));
    await f.until(() => f.asked.length > sent);
    await act();
    assert.equal((await cut).events.at(-1)!.type, 'error');
    await f.until(() => ended(pid) && f.asked.at(-1)!.cut);
    await f.still(sent + 1);
  };
  f.answers(async (reply, words) => { reply.begin().open().write('답'); if (words === '말하는 중') await tick(5000); reply.shut().end(); });
  let seat = await f.start();
  await f.agree(seat);
  await end(() => f.send('f_shop/submarine/talk/close', seat), seat);
  assert.equal((await f.say(seat, '안녕')).json.code, 'consent');
  await f.agree(seat);
  await end(async () => { const there = await f.start('f_other'); await f.agree(there, {}, 'f_other'); await f.sayAt('f_other', there, '새 보드의 말'); f.asked.pop(); }, seat);
  seat = await f.start();
  await f.agree(seat);
  await end(() => f.restart(), seat);
  assert.equal(f.pids().length, 4);
});

test('다른 보드에서 연 대화는 앞 보드의 말을 모른다', real, async (t) => {
  const f = await fixture(t);
  await f.agree(await f.start());
  const seat = await f.start('f_shop');
  await f.agree(seat);
  await f.say(seat, '첫 보드 이야기');
  const there = await f.start('f_other');
  await f.agree(there, {}, 'f_other');
  await f.sayAt('f_other', there, '여기는');
  assert.doesNotMatch(f.asked.at(-1)!.text, /첫 보드 이야기/);
});

test('대화를 비우면 프로그램도 바뀌고, 비운 말은 어디로도 나가지 않는다', real, async (t) => {
  const f = await fixture(t), seat = await f.start();
  f.answers(async (reply, words) => { reply.begin().open().write('비밀 답'); if (words === '비밀 끼어든 말') await tick(5000); reply.shut().end(); });
  await f.agree(seat);
  await f.say(seat, '비밀 앞선 말');
  const cut = await f.say(seat, '비밀 끼어든 말', { on: (event) => { if (event.type === 'delta') void f.send('f_shop/assistant/clear', {}); } });
  assert.match(failure(cut.events), /대화를 비워 답을 멈췄습니다/);
  await f.still(2);
  f.answers(plainly);
  assert.equal((await f.say(seat, '새로')).said, '네');
  assert.doesNotMatch(said(f.asked[2]).join('\n'), /비밀|넘겨받지 않았다/);
  assert.equal(f.pids().length, 2);
  assert.ok(ended(f.pids()[0]));
});

test('로그인이 없거나 Claude Code가 없거나 닿지 않으면 까닭을 말하고 멈춘다. OpenCodex로 묻지 않는다', real, async (t) => {
  const none = await fixture(t, { executable: '/no/such/claude' }), nobody = await none.start(), { status, json } = await none.agree(nobody);
  assert.deepEqual([status, json.error], [502, '이 Mac에서 Claude를 찾지 못했습니다. 설치되어 있는지 확인하세요. 그런 뒤 다시 말해 주세요.']);
  assert.equal((await none.say(nobody, '안녕')).json.code, 'consent');
  // Without a way of its own it is the program that the rest of Anthill would use.
  const plain = await talkApp(t, { model: 'anthropic/' + MODEL, submarineTalk: true, submarineLuna: true, executables: { codex: '/no/such/codex', claude: '/no/such/claude' }, openCodexUrl: 'http://127.0.0.1:9' });
  assert.match((await plain.agree(await plain.start())).json.error, /^이 Mac에서 Claude를 찾지 못했습니다/);
  const out = await fixture(t, { key: '' }), seat = await out.start();
  assert.equal((await out.agree(seat)).status, 200);
  assert.equal(failure((await out.say(seat, '안녕')).events), 'Claude Code 로그인이 필요합니다. 터미널에서 claude를 열어 로그인한 뒤 다시 말해 주세요.');
  assert.equal(out.asked.length, 0);
  const cut = await fixture(t), there = await cut.start();
  cut.answers(({ response }) => { response.socket!.destroy(); });
  await cut.agree(there);
  const { events } = await cut.say(there, '안녕');
  assert.deepEqual(types(events), ['heard', 'heard', 'error']);
  assert.equal(failure(events), 'Anthropic에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요. 그런 뒤 다시 말해 주세요.');
  assert.equal(cut.asked.length, 2, 'once more on a new connection, and that is all');
});

test('끊기거나 대화가 너무 길어지면 한 번만 새로 이어, 앞말과 하다 만 답을 글로 넘긴다', real, async (t) => {
  const f = await fixture(t), seat = await f.start();
  let full = true;
  f.answers(async (reply, words) => {
    if (words === '긴 말' && full) { full = false; return reply.response.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'prompt is too long: 1000001 tokens > 1000000 maximum' } })); }
    if (words === '첫 말') { reply.begin().open().write('하다 만 답'); await tick(5000); return reply.shut().end(); }
    reply.begin().say('네').end();
  });
  await f.agree(seat);
  let second: ReturnType<typeof f.say> | undefined;
  await f.say(seat, '첫 말', { on: (event) => { if (event.type === 'delta') second ??= f.say(seat, '둘째 말'); } });
  await second;
  const { events, said: answer } = await f.say(seat, '긴 말');
  assert.deepEqual([types(events), answer], [['heard', 'heard', 'delta', 'done'], '네']);
  assert.match(latest(f.asked.at(-1)!), /<지금까지의 대화>\n사람: 첫 말\n서브마린: 하다 만 답 \(여기서 멈춤\)\n사람: 둘째 말\n서브마린: 네\n<\/지금까지의 대화>\n<보드>[\s\S]*<말>긴 말<\/말>$/);
  assert.equal(f.pids().length, 2);
});

test('제때 끝나지 않은 답은 멈추고 떠 있던 제안을 내리며, 같은 프로그램이 다음 말을 받는다', real, async (t) => {
  const f = await fixture(t, { most: { ms: 1500 } }), seat = await f.start();
  f.answers(async (reply, words, { text }) => {
    reply.begin();
    if (words === '넣어 줘' && !text.includes('tool_result')) { await reply.call('mcp__board__propose', INSERT); return reply.end('tool_use'); }
    if (words === '늦게') await tick(5000);
    reply.say('네').end();
  });
  await f.agree(seat);
  const [card] = proposed((await f.say(seat, '넣어 줘')).events);
  assert.match(failure((await f.say(seat, '늦게')).events), /초 안에 답을 마치지 못해/);
  assert.equal((await f.confirm(seat, card)).json.code, 'stale_proposal');
  assert.equal((await f.say(seat, '다시')).said, '네');
  assert.match(latest(f.asked.at(-1)!), /떠 있던 제안을 내렸다/);
  assert.equal(f.pids().length, 1);
});

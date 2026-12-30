import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { createElement, isValidElement, type FormEvent, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { normalizeNode, withoutNoise, type AssistantMessage, type FlowDoc } from '@aflow/core';
import type { Api } from './api.ts';
import type { SubmarineActions } from './SubmarineBar.tsx';
import type { SubmarineSession, SubmarineView } from './submarineSession.ts';
import { boardComposer } from './assistantComposer.ts';
import { logOf, wipedOut, type Beside, type TalkLine } from './submarineSide.ts';

const hooks = registerHooks({ load: (url, context, next) => url.endsWith('.css') ? { format: 'module', shortCircuit: true, source: '' } : next(url, context) });
const { Assistant } = await import('./Assistant.tsx'), { SubmarineBar } = await import('./SubmarineBar.tsx');
hooks.deregister();

/** One talk: the bar over the board holds a line, and the rest is in the tab beside it. */
const time = (at: number) => new Date(Date.UTC(2026, 11, 28) + at * 1000).toISOString(), clock = (at: number) => Date.parse(time(at));
const message = (id: string, role: 'user' | 'assistant', body: string, at: number, more: Partial<AssistantMessage> = {}): AssistantMessage => ({ id, flow_id: 'f', role, actor: '나', body, intent: 'chat', questions: [], proposal: null, agent: 'codex', model: 'gpt-6-luna', effort: null, status: 'done', error: null, created_at: time(at), updated_at: time(at), ...more });
const spoken = (id: string, role: 'user' | 'assistant', body: string, at: number, more: Partial<AssistantMessage> = {}) => message(id, role, body, at, { agent: null, model: 'anthropic/claude-sonnet-5-6', submarine: {}, ...more });
const line = (role: 'user' | 'assistant', text: string, at: number) => ({ role, text, at: clock(at) });
const names = (items: ReturnType<typeof logOf>) => items.map((item) => item.message ? item.message.id : '~' + item.line.text);

test('진행 중인 말은 저장본이 오면 한 번만 보이고, 닿지 못한 말은 제 차례에 남는다', () => {
  const old = [message('m1', 'user', '응', 0), spoken('s0', 'user', '응', 1)];
  assert.deepEqual(names(logOf(old, [line('user', '응', 10), line('assistant', '네, 이 흐', 11)])), ['m1', 's0', '~응', '~네, 이 흐']);
  assert.deepEqual(names(logOf([...old, spoken('s1', 'user', '응', 10.5)], [line('user', '응', 10), line('assistant', '네, 이 흐', 11)])), ['m1', 's0', 's1', '~네, 이 흐']);
  assert.deepEqual(names(logOf([...old, spoken('s1', 'user', '응', 10.5), spoken('s2', 'assistant', '네, 이 흐름은', 12)], [line('user', '응', 10), line('assistant', ' 네, 이 흐름은\n', 11)])), ['m1', 's0', 's1', 's2']);
  // One that never got through stands before what came after it, also a request to the other one.
  const later = [...old, message('m2', 'user', '정리해 줘', 25), spoken('s3', 'user', '다시', 30)];
  assert.deepEqual(names(logOf(later, [line('user', '못 간 말', 20), line('user', '다시', 29)])), ['m1', 's0', '~못 간 말', 'm2', 's3']);
  // The same words twice are two lines.
  assert.deepEqual(names(logOf([spoken('s4', 'user', '응', 41)], [line('user', '응', 40), line('user', '응', 42)])), ['s4', '~응']);
  assert.deepEqual(names(logOf(old, [])), ['m1', 's0']);
});

test('한 번에 온 같은 답이 화면보다 먼저 저장돼도 말과 답은 한 번씩만 보인다', () => {
  const answer = '과일을 열두 개 심는 이야기네요.', stored: AssistantMessage[] = [], lines: TalkLine[] = [];
  for (let i = 0; i < 4; i++) {
    // What is written down is a moment older than the line that the window made of it.
    const at = 10 * i, asked = line('user', i % 2 ? '응' : '그래', at);
    lines.push(asked);
    assert.deepEqual(names(logOf(stored, lines)), [...stored.map(({ id }) => id), '~' + asked.text], 'not written down yet');
    lines.push({ ...line('assistant', answer, at + 2), since: asked.at });
    assert.deepEqual(names(logOf(stored, lines)), [...stored.map(({ id }) => id), '~' + asked.text, '~' + answer], 'an older answer is not this one');
    stored.push(spoken('u' + i, 'user', asked.text, at + 1), spoken('a' + i, 'assistant', answer, at + 1.99));
    assert.deepEqual(names(logOf(stored, lines)), stored.map(({ id }) => id));
  }
});

test('앞 답이 끝나기 전에 다음 말을 해도 저장본과 하나씩 짝지어진다', () => {
  const first = line('user', '포장 뒤에', 1), second = line('user', '사진 넣어 줘', 2);
  const lines: TalkLine[] = [first, second, { ...line('assistant', '네.', 3), since: first.at }, { ...line('assistant', '네.', 6), since: second.at }];
  const stored = [spoken('u1', 'user', '포장 뒤에', 1.5), spoken('a1', 'assistant', '네.', 4), spoken('u2', 'user', '사진 넣어 줘', 4.1), spoken('a2', 'assistant', '네.', 5.9)];
  assert.deepEqual(names(logOf(stored, lines)), ['u1', 'a1', 'u2', 'a2']);
  assert.deepEqual(names(logOf(stored.slice(0, 3), lines)), ['u1', 'a1', 'u2', '~네.'], 'the second answer is still on its way');
  assert.deepEqual(names(logOf(stored.slice(0, 1), lines)), ['u1', '~사진 넣어 줘', '~네.', '~네.']);
  // The server heard more of one that was stopped.
  const stopped = { ...line('assistant', '재고를', 9), since: clock(8) };
  assert.deepEqual(names(logOf([...stored, spoken('a3', 'assistant', '재고를 확인하고', 8.9)], [...lines, stopped])), ['u1', 'a1', 'u2', 'a2', 'a3']);
});

test('기록이 통째로 바뀌면 비운 것이고, 처음 읽거나 더해지거나 고쳐진 것은 아니다', () => {
  const a = message('a', 'user', '하나', 1), b = message('b', 'assistant', '둘', 2), c = message('c', 'user', '비운 뒤', 3);
  assert.deepEqual([wipedOut([a, b], []), wipedOut([a, b], [c])], [true, true], 'also when something new came before it was seen');
  assert.deepEqual([wipedOut([], []), wipedOut([], [a]), wipedOut([a], [a, b]), wipedOut([a, b], [a, { ...b, body: '셋' }])], [false, false, false, false]);
});

test('글자가 없는 말과 바로 뒤의 답은 목록과 수에서 빠지고, 편집이 달린 답과 오른쪽 AI의 말은 남는다', () => {
  const edit = { edit: { proposal_id: 'p', summary: '메모', state: 'saved' as const } };
  const all = [spoken('n1', 'user', '.', 0), spoken('n2', 'assistant', '네, 듣고 있어요.', 1), spoken('u1', 'user', '넣어 줘', 2), spoken('a1', 'assistant', '넣었어요.', 3), spoken('n3', 'user', ' … ', 4), message('m1', 'user', '.', 5), spoken('n4', 'assistant', '네?', 6),
    spoken('n5', 'user', '.', 7), spoken('a2', 'assistant', '고쳤어요.', 8, { submarine: edit }), spoken('n6', 'user', '.', 9), spoken('u2', 'user', '고마워', 10), spoken('a3', 'assistant', '네.', 11)];
  assert.deepEqual(withoutNoise(all).map(({ id }) => id), ['u1', 'a1', 'm1', 'a2', 'u2', 'a3']);
  // A noise in between does not take the answer away from what was asked before it. Only one that nothing real waited for goes.
  const asked = [spoken('u1', 'user', '재고 설명해 줘', 0), spoken('n1', 'user', '.', 1), spoken('a1', 'assistant', '재고는 셋이에요.', 2), spoken('n2', 'user', '.', 3), spoken('n3', 'assistant', '네, 듣고 있어요.', 4),
    spoken('u2', 'user', '포장은', 5), spoken('u3', 'user', '배송도', 6), spoken('n4', 'user', '.', 7), spoken('n5', 'user', '. .', 8), spoken('a2', 'assistant', '포장은 하나예요.', 9), spoken('a3', 'assistant', '배송은 둘이에요.', 10)];
  assert.deepEqual(withoutNoise(asked).map(({ id }) => id), ['u1', 'a1', 'u2', 'u3', 'a2', 'a3']);
});

const nothing = () => {}, act = new Proxy({}, { get: () => nothing }) as SubmarineActions;
const sound = { view: () => ({ level: 0, text: '', guess: '', speaking: false, settling: false }), subscribe: () => nothing } as unknown as SubmarineSession['sound'];
const proposal: NonNullable<SubmarineView['proposal']> = { id: 'p', turn: 't', summary: '지우기 · B / 연결 · A → C', steps: ['지우기 · B', '연결 · A → C'], changes: '지우는 노드 1', ways: ['A → C'], keeps: true, lines: ['설명이 적힌 노드를 지웁니다.'], texts: [{ name: 'A의 본문', lead: '', was: '옛 글', now: '새 글', tail: '' }] };
const view = (more: Partial<SubmarineView> = {}): SubmarineView => ({ on: true, starting: false, phase: 'idle', say: '편하게 말해 보세요.', tone: 'plain', choices: [], resumable: false, points: [], lock: 'idle', live: false, halted: false, turn: 't', mic: 'on', speaking: false, queued: 0, canUndo: false, fresh: false, elsewhere: false,
  map: { nodes: 3, lines: 2 }, talk: { model: 'anthropic/claude-sonnet-5-6', name: 'Claude Sonnet 5.6', vendor: 'Anthropic', opening: false, answer: '두 번째 답입니다.' }, luna: { on: true, thinking: false, failed: false, lines: [{ role: 'user', text: '첫 말' }, { role: 'assistant', text: '두 번째 답입니다.' }] }, ...more });
const bar = (of: SubmarineView, aside = true) => renderToStaticMarkup(createElement(SubmarineBar, { view: of, sound, act, aside, openAside: nothing }));

test('대화 중의 막대에는 듣는 상태와 답 한 줄, 단추만 있고, 제안이 뜨면 요약과 취소와 확정이 더해진다', () => {
  const plain = bar(view());
  for (const has of ['듣는 중', '두 번째 답입니다.', 'Claude Sonnet 5.6 · Anthropic에 보냄', '음소거', '중지', '서브마린 끄기']) assert.ok(plain.includes(has), has);
  for (const no of ['첫 말', '글로 시키기', '<ol', '이 보드 ·', '확정', '대화 끄기']) assert.ok(!plain.includes(no), no);
  const card = bar(view({ phase: 'confirm', proposal }));
  for (const has of [proposal.summary, '취소', '확정']) assert.ok(card.includes(has), has);
  for (const no of ['<ol', '옛 글', '저장 뒤 연결', '설명이 적힌 노드를']) assert.ok(!card.includes(no), no);
  assert.ok(bar(view({ luna: { on: false, thinking: false, failed: false, lines: [] } })).includes('Anthropic에 보냄') && !card.includes('확정을 눌러'));
  // Something said by the program comes before the answer.
  assert.ok(bar(view({ say: '저장했습니다.', tone: 'done', talk: { ...view().talk!, answer: undefined } })).includes('저장했습니다.'));
});

test('오른쪽 칸이 보이지 않으면 막대가 주의와 바뀌는 글을 보이고, 대화를 여는 단추를 둔다', () => {
  const card = bar(view({ phase: 'confirm', proposal }), false);
  for (const has of ['설명이 적힌 노드를 지웁니다.', '새 글', '대화 열기']) assert.ok(card.includes(has), has);
  assert.ok(!bar(view()).includes('대화 열기'));
});

test('처음 켤 때는 받는 곳과 보내는 것을 먼저 보이고, 예전 엔진의 막대는 그대로다', () => {
  const ask = bar(view({ on: false, talk: undefined, luna: undefined, asking: { model: 'anthropic/claude-sonnet-5-6', name: 'Claude Sonnet 5.6', vendor: 'Anthropic' } }));
  for (const has of ['받는 곳', 'Anthropic의 Claude Sonnet 5.6', '이 Mac의 Claude Code', '보내는 것', '보내지 않는 것', '앞으로 서브마린을 켜는 보드에 적용합니다', '동의하고 시작']) assert.ok(ask.includes(has), has);
  for (const no of ['듣는 중', '대화 켜기', '이 보드에서만', '단추로만']) assert.ok(!ask.includes(no), no);
  const before = bar(view({ talk: undefined, luna: undefined, phase: 'confirm', proposal }));
  for (const has of ['글로 시키기', '설명이 적힌 노드를 지웁니다.', '저장 뒤 연결', '<ol']) assert.ok(before.includes(has), has);
});

const doc = { flow: { id: 'f', title: '주문', layout: 'LR', rev: 1, mode: 'concept', created_at: '', updated_at: '' }, nodes: ['a', 'b', 'c'].map((id) => normalizeNode({ id, title: id })), edges: [] } as unknown as FlowDoc;
const beside = (more: Partial<Beside> = {}): Beside => ({ name: 'Claude Sonnet 5.6', lines: [], thinking: false, held: false, opening: false, canUndo: false, sound, map: undefined, send: nothing, undo: nothing, close: nothing, revoke: nothing, ...more });
const tab = (messages: AssistantMessage[], submarine?: Beside) => renderToStaticMarkup(createElement(Assistant, { api: {} as Api, doc, messages, update: nothing, human: true, preview: null, setPreview: nothing, pendingEdits: false, submarine }));

test('AI 탭은 서브마린의 말을 같은 목록에 이어 보이고, 입력칸이 누구에게 가는지 적는다', () => {
  const messages = [message('m1', 'user', '사이드바 말', 0), message('m2', 'assistant', '사이드바 답', 1), spoken('s1', 'user', '말로 한 말', 2), spoken('s2', 'assistant', '지울까요?', 3, { submarine: { edit: { proposal_id: 'p', summary: '지우기 · B', state: 'withdrawn' } } })];
  const html = tab(messages, beside({ lines: [line('assistant', '오는 중인 글', 5)], thinking: true, card: { proposal, queued: 0 } }));
  const at = ['사이드바 말', '사이드바 답', '말로 한 말', '지울까요?', '오는 중인 글', '설명이 적힌 노드를 지웁니다.'].map((one) => html.indexOf(one));
  assert.ok(at.every((one, i) => one > 0 && (!i || one > at[i - 1])), at.join());
  for (const has of ['지우기 · B', '저장하지 않음', '새 글', '저장 뒤 연결', '서브마린 · Claude Sonnet 5.6', '서브마린에게 보낼 말', '대화 끄기']) assert.ok(html.includes(has), has);
  // The head of the tab already names the model, and there is little room above the field.
  const composer = tab([], beside({ canUndo: true })).split('<form')[1];
  for (const has of ['방금 것 되돌리기', '대화 끄기', '동의 거두기', '여기에 써도 됩니다']) assert.ok(composer.includes(has), has);
  for (const no of ['Claude Sonnet 5.6', '서브마린이 받습니다', '연결하는 중']) assert.ok(!composer.includes(no), no);
  assert.ok(tab([], beside({ opening: true })).split('<form')[1].includes('연결하는 중입니다.'));
  assert.ok(!html.includes('최근 대화를 함께 보냅니다'));
  // Off, the record stays and the box is the assistant's again.
  const off = tab(messages);
  assert.ok(off.includes('말로 한 말') && off.includes('저장하지 않음') && off.includes('에이전트에게 보낼 내용') && !off.includes('대화 끄기'));
});

test('서브마린이 켜져 있으면 답을 기다리는 사이드바 요청이 입력을 막지 않는다', () => {
  const pending = [message('m1', 'user', '고쳐 줘', 0), message('m2', 'assistant', '', 1, { status: 'pending' })];
  const field = (html: string) => /<textarea[^>]*>/.exec(html)![0];
  assert.ok(!field(tab(pending, beside())).includes('readOnly'));
  assert.ok(field(tab(pending, beside({ held: true }))).includes('readOnly'));
});

test('제안이 보드를 잠근 동안에도 대화 비우기는 눌리고, 그리거나 저장하는 동안에는 눌리지 않는다', () => {
  const said = [message('m1', 'user', '말', 0)], button = (submarine?: Beside) => /<button[^>]*>대화 비우기/.exec(tab(said, submarine))![0];
  const waiting = button(beside({ card: { proposal, queued: 0 } }));
  assert.ok(waiting.includes('data-submarine-control=""') && !waiting.includes('disabled'), waiting);
  assert.ok(button(beside({ held: true })).includes('disabled=""'));
  assert.ok(!button().includes('data-submarine-control') && !button().includes('disabled'));
});

/** The tab with something in its field, and the press of Enter there. There is no document here, so the form is taken out of what is drawn. */
function typed(text: string, submarine?: Beside, more: { api?: object; messages?: AssistantMessage[] } = {}) {
  const id = 'typed-' + ++boards, had = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let submit: ((event: FormEvent) => void) | undefined;
  const props = { api: (more.api ?? {}) as Api, doc: { ...doc, flow: { ...doc.flow, id } }, messages: more.messages ?? [], update: nothing, human: true, preview: null, setPreview: nothing, pendingEdits: false, submarine };
  const find = (at: ReactNode): void => {
    if (Array.isArray(at)) return at.forEach(find);
    if (!isValidElement<{ children?: ReactNode; onSubmit?: typeof submit }>(at)) return;
    if (at.type === 'form') submit = at.props.onSubmit;
    find(at.props.children);
  };
  const Probe = () => { const drawn = Assistant(props); find(drawn); return drawn; };
  const composer = boardComposer(id, { draft: text, intent: 'chat', reviewingHere: false });
  // The field is kept per board only where there is a window.
  Object.defineProperty(globalThis, 'window', { value: {}, configurable: true });
  try { const html = renderToStaticMarkup(createElement(Probe)); return { html, composer, enter: () => submit!({ preventDefault: nothing } as FormEvent) }; }
  finally { if (had) Object.defineProperty(globalThis, 'window', had); else delete (globalThis as { window?: unknown }).window; }
}
let boards = 0;

test('서브마린이 켜져 있으면 노드를 추가하라는 말도 서브마린으로 가고, 바로 저장하지 않는다', async () => {
  for (const text of ['노드 하나 추가해 줘', '검토 노드 추가', '/노드 검토', '/노드', '/노드 이름, 여럿!', '흐름을 설명해 줘']) {
    const sent: string[] = [], added: object[] = [];
    const t = typed(text, beside({ send: (said) => { sent.push(said); } }), { api: { nodeAdd: async (one: object) => { added.push(one); return {}; } } });
    for (const no of ['assistant-quick', '바로 추가', 'aria-label="노드 추가"', '명령에 노드 이름']) assert.ok(!t.html.includes(no), text + ': ' + no);
    assert.ok(t.html.includes('aria-label="보내기"') && !/<button type="submit"[^>]*disabled/.test(t.html), text);
    t.enter();
    await Promise.resolve();
    assert.deepEqual([sent, added, t.composer.read().draft], [[text], [], ''], text);
  }
});

test('서브마린이 꺼져 있으면 노드를 바로 추가하는 것은 그대로다', async () => {
  const added: { title?: string }[] = [], t = typed('검토 노드 추가', undefined, { api: { nodeAdd: async (one: { title?: string }) => { added.push(one); return { title: '검토', created: true, rev: 2 }; } } });
  assert.ok(t.html.includes('‘검토’ 노드 바로 추가') && t.html.includes('aria-label="노드 추가"'));
  t.enter();
  await new Promise((done) => setTimeout(done));
  assert.deepEqual([added.map(({ title }) => title), t.composer.read().draft], [['검토'], '']);
  assert.ok(typed('/노드 이름, 여럿!').html.includes('명령에 노드 이름 하나를 적어 주세요.'));
});

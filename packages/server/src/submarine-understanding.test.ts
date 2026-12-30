import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  beginDialogue, cancelOpen, normalizeNode, parseSubmarineDialogueRequest, recordSaid, selectDialogue, type FlowDoc, type SubmarineDialogueRequest,
} from '@aflow/core';
import { outline, reasonSubmarine } from './submarine-context.ts';
import { converseSubmarine } from './submarine-dialogue.ts';
import { settle } from './submarine-understanding.ts';

const doc: FlowDoc = {
  flow: { id: 'synthetic', title: '합성 공정', layout: 'LR', rev: 7, created_at: '', updated_at: '', mode: 'concept', arrange: 'free' },
  nodes: [['order', '수주 확인'], ['cut', '절단'], ['weld', '용접'], ['check', '검사'], ['grind', '연마'], ['paint', '도장'], ['dry', '건조'], ['final', '검사'], ['pack', '포장']]
    .map(([id, title]) => normalizeNode({ id, title, kind: 'draft' })),
  edges: [['e1', 'order', 'cut'], ['e2', 'cut', 'weld'], ['e3', 'weld', 'check'], ['e4', 'check', 'grind'], ['e5', 'grind', 'paint'], ['e6', 'paint', 'dry'], ['e7', 'dry', 'final'], ['e8', 'final', 'pack']]
    .map(([id, source, target]) => ({ id, source, target, label: '' })),
};
const turn = (id: string, text: string) => ({ id, text, nodes: [], rev: 7, allowed: true, state: 'open' as const });
const first = (id: string, text: string) => ({ id, text });
const said = (id: string, text: string) => ({ ...turn(id, text), state: 'answered' as const });
const mentioned = '치수 검사를 넣는다면 절단이랑 용접 사이가 좋을 것 같아';
const command = '그래, 아까 말한 데에 치수 검사 넣자';

/** The model puts the step on the line from 연마 to 도장, which nobody said, every time it is asked. */
const wrongLine = (context: string) => {
  const { board } = JSON.parse(context) as { board: { nodes: { id: string; title: string }[]; lines: string[][] } };
  const name = new Map(board.nodes.map(node => [node.id, node.title]));
  const found = board.lines.find(([, from, to]) => name.get(from) === '연마' && name.get(to) === '도장');
  assert.ok(found, '모의 모델이 고를 선이 자료에 없습니다.');
  return found[0];
};
const step = (quote: string) => ({ do: 'add', kind: 'draft', said: quote, title: '치수 검사', where: 'line', of: 'r1' });

async function converse(text: string, more: Partial<SubmarineDialogueRequest> = {}, flow = doc) {
  const request = parseSubmarineDialogueRequest({
    rev: 7, v: 3, now: [turn('u3', text)], before: [], hidden: 0, notes: [], events: [], pairs: [], focus: [], withheld: [], ...more,
  });
  return converseSubmarine({
    doc: flow, request, signal: new AbortController().signal, now: () => flow,
    consent: { scope: 3, model: 'fixture', active: () => true },
  }, async ({ context }) => ({ text: JSON.stringify({
    acts: [{ id: 'u3', act: 'command', quote: text }], say: [], facts: [], options: [], ask: null, restore: null, memory: [],
    edit: { refs: [{ as: 'r1', by: 'line', said: text, line: wrongLine(context) }], steps: [step(text)], excluded: [], evidence: { quote: text } },
  }), model: 'fixture', elapsedMs: 1 }));
}
const lines = (reply: { ask?: { options?: { target?: { id: string } }[] } }) => reply.ask?.options?.map(option => option.target?.id) ?? [];
const earlier = { opening: first('u1', mentioned), before: [{ id: 'a2', to: ['u1'], text: '좋은 자리입니다.', nodes: ['cut', 'weld', 'grind', 'paint'], rev: 7 }] };

test('CF-F07: a line that only the model chose is not offered; the place said just before is', async () => {
  const reply = await converse(command, earlier);
  assert.equal(reply.edit, undefined);
  assert.deepEqual(lines(reply), ['e2']);
});

test('CF-F07: the last thing the user said wins over the opening', async () => {
  const reply = await converse(command, { opening: first('u1', mentioned), before: [said('u2', '아니 연마랑 도장 사이로 생각이 바뀌었어')] });
  assert.equal(reply.edit, undefined);
  assert.deepEqual(lines(reply), ['e5']);
});

test('CF-F07: two places said before leave no candidate and no edit', async () => {
  const reply = await converse(command, { opening: first('u1', '절단, 용접, 검사 순서를 보고 있어') });
  assert.equal(reply.edit, undefined);
  assert.ok(reply.ask);
  assert.deepEqual(lines(reply), []);
});

test('CF-F07: without any words about a place the model line is left out of the question', async () => {
  const reply = await converse(command);
  assert.equal(reply.edit, undefined);
  assert.ok(reply.ask);
  assert.deepEqual(lines(reply), []);
});

test('CF-F07: older words do not stand in while the current words name another step', async () => {
  const reply = await converse('건조 쪽에 치수 검사 넣자', earlier);
  assert.equal(reply.edit, undefined);
  assert.deepEqual(lines(reply), []);
});

test('CF-F07: without the conversation route the same question has no unproven candidate', async () => {
  const history = [{ role: 'user' as const, text: mentioned }];
  const reply = await reasonSubmarine({ doc, request: { rev: 7, text: command, focus: [], history }, signal: new AbortController().signal },
    async ({ context }) => ({ text: JSON.stringify({ act: 'edit', refs: [{ as: 'r1', by: 'line', said: command, line: wrongLine(context) }],
      steps: [step(command)], excluded: [], facts: [], options: [], text: '넣겠습니다.' }), model: 'fixture', elapsedMs: 1 }));
  assert.notEqual(reply.kind, 'propose');
  assert.ok(!reply.options?.some(option => option.target?.id === 'e5'));
});

test('CF-F07: a place that was refused is not offered, now or from before', async () => {
  for (const reply of [
    await converse(command, { opening: first('u1', '절단이랑 용접 사이 말고 다른 데를 찾아보자') }),
    await converse('절단이랑 용접 사이 말고 치수 검사 넣자', earlier),
  ]) {
    assert.equal(reply.edit, undefined);
    assert.ok(reply.ask);
    assert.deepEqual(lines(reply), []);
  }
});

test('CF-F07: words that were stopped are no evidence for a candidate', async () => {
  const stopped = cancelOpen(recordSaid(beginDialogue('synthetic'), { text: mentioned, rev: 7, allowed: true }), 'stop');
  const window = selectDialogue(recordSaid(stopped, { text: command, rev: 7, allowed: true }));
  const reply = await converse(command, { ...window, now: [turn('u3', command)] });
  assert.equal(window.opening?.text, command);
  assert.equal(reply.edit, undefined);
  assert.deepEqual(lines(reply), []);
});

test('CF-F07: a missing, broken or older context only asks again', () => {
  const sent = outline(doc, { rev: 7, text: command, focus: [], history: [] });
  const raw = JSON.stringify({ act: 'edit', refs: [{ as: 'r1', by: 'line', said: command, line: [...sent.lines.keys()][0] ?? '@e1' }],
    steps: [step(command)], excluded: [], facts: [], options: [], text: '넣겠습니다.' });
  const lined = { ...sent, lines: new Map([['@e1', doc.edges[4]]]) };
  for (const context of [undefined, '', '{', 'null', '[]', sent.context, JSON.stringify({ opening: { text: 7 }, hidden: 0 }), JSON.stringify({ opening: { text: mentioned } })]) {
    assert.throws(() => settle(raw.replace(/"line":"[^"]*"/, '"line":"@e1"'), { ...lined, context: context as string }, { doc, turns: [], rev: 7, text: command }),
      (error: any) => error.question?.kind === 'clarify' && !error.question.options, String(context));
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSubmarineGraph, normalizeNode, planCommand, SUBMARINE_TALK_SCOPE, type AgentCommand, type AppLocale, type FlowDoc, type SpeechLocale, type TalkEvent } from '@aflow/core';
import { parseIntent } from '../../web/src/submarineIntent.ts';
import { findAll, type Utterance } from '../../web/src/submarineTarget.ts';
import { pointsOf } from '../../web/src/submarineTalk.ts';
import type { Submarine } from './agent-gate.ts';
import { withLocale } from './language.ts';
import { converseSubmarine, type DialogueInput } from './submarine-dialogue.ts';
import { spokenConnection } from './submarine-spoken-edit.ts';
import { TalkLine, type ToolAnswer } from './submarine-talk-line.ts';
import type { TalkRecord } from './submarine-talk-record.ts';
import { SubmarineTalk } from './submarine-talk.ts';

const doc: FlowDoc = {
  flow: { id: 'board', title: 'Fixture', layout: 'LR', rev: 3, created_at: '', updated_at: '', mode: 'concept', arrange: 'free' },
  nodes: [
    normalizeNode({ id: 'a', title: 'First', kind: 'draft' }),
    normalizeNode({ id: 'b', title: 'Second', kind: 'draft', x: 250 }),
    normalizeNode({ id: 'c', title: 'this proposal', kind: 'draft', x: 500 }),
  ],
  edges: [{ id: 'line', source: 'a', target: 'b', label: '' }],
};
const graph = buildSubmarineGraph(doc);
const authority = { graph, allowed: (id: string) => graph.nodes.has(id), title: (id: string) => graph.nodes.get(id)!.title };

const cases = [
  ['en', 'en-US', 'Connect this one to that one', ['this', 'one'], ['that', 'one']],
  ['ja', 'ja-JP', 'ここからあそこへつないで', ['ここから'], ['あそこへ']],
  ['zh-Hans', 'zh-CN', '把这个节点连到那个节点', ['这个', '节点'], ['那个', '节点']],
  ['zh-Hant', 'zh-TW', '把這個節點連到那個節點', ['這個', '節點'], ['那個', '節點']],
  ['es', 'es-ES', 'Conecta este nodo con ese nodo', ['este', 'nodo'], ['ese', 'nodo']],
  ['fr', 'fr-FR', 'Relie ce nœud à celui-là', ['ce', 'nœud'], ['celui', 'là']],
] as const satisfies readonly [AppLocale, SpeechLocale, string, readonly string[], readonly string[]][];

function utterance([locale, , text, first, second]: typeof cases[number]): Utterance {
  const at = (parts: readonly string[], start: number) =>
    parts.map((text, i) => ({ text, from: start + i * 110, to: start + i * 110 + 100 }));
  return {
    locale, text, board: doc.flow.id, from: 0, to: 1600,
    words: [...at(first, 300), ...at(second, 1000)],
    pointing: [
      { kind: 'circle', board: doc.flow.id, from: 290, to: 530, nodes: ['a'] },
      { kind: 'circle', board: doc.flow.id, from: 990, to: 1230, nodes: ['b'] },
    ],
  };
}

function targets(said: Utterance) {
  const intent = parseIntent(said.text, said.locale);
  assert.equal(intent.kind, 'connect');
  return findAll([intent.from, intent.to], said, { id: doc.flow.id, nodes: doc.nodes }, {});
}

function server(said: Utterance, speech: SpeechLocale) {
  const cues = pointsOf(said).map(({ how, said, nodes }) => ({ sure: how === 'sure', said, nodes }));
  return withLocale('en', () => spokenConnection(said.text, cues, authority), speech);
}

for (const sample of cases) {
  test(sample[0] + ' binds complete pointing words independently in the browser and server', () => {
    const said = utterance(sample);
    assert.deepEqual(targets(said), [{ id: 'a' }, { id: 'b' }]);
    assert.deepEqual(server(said, sample[1]), { from: 'a', to: 'b' });
  });

  test(sample[0] + ' preserves options when pointing evidence is incomplete or ambiguous', () => {
    const said = utterance(sample);
    const [first, ...rest] = said.words!;
    for (const uncertain of [
      { ...said, words: [{ ...first, about: true as const }, ...rest] },
      { ...said, words: undefined },
      { ...said, words: [{ ...first, to: NaN }, ...rest] },
      { ...said, pointing: [{ ...said.pointing[0], nodes: ['a', 'c'] }, ...said.pointing] },
      { ...said, pointing: [...said.pointing, { ...said.pointing[0], nodes: ['c'] }] },
    ]) {
      const found = targets(uncertain);
      assert.ok(found.every(item => 'options' in item && item.options.some(({ id }) => id === 'a')));
      assert.equal(server(uncertain, sample[1]), 'unclear');
    }
  });
}

function dialogue(text: string): DialogueInput {
  return {
    doc, now: () => doc, signal: new AbortController().signal,
    request: {
      rev: 3, v: 1, now: [{ id: 'u1', rev: 3, state: 'open', allowed: true, text, nodes: [] }],
      before: [], hidden: 0, notes: [], events: [], pairs: [], focus: [], withheld: [],
    },
    consent: { scope: 3, model: 'fixture', active: () => true },
  };
}
const never = async () => assert.fail('Deterministic commands must not call a model');

test('an explicit proposal rename needs the attested card and preserves its edit', async () => {
  const text = 'Rename this proposal to “Packing now”';
  const input = dialogue(text);
  const command = { type: 'insert', edge: 'line', source: 'a', target: 'b', kind: 'draft', title: 'Packing' } as const;
  const open = { about: 'card', command, choices: [] } as const;
  const attestation = (rev: number): NonNullable<DialogueInput['attestation']> => ({
    event: () => true, note: () => true, open: () => ({ rev, asked: false, open: { ...open, choices: [] } }),
  });
  const run = (input: DialogueInput) => withLocale('en', () => converseSubmarine(input, never));
  const changed = await run({ ...input, request: { ...input.request, pending: 'Packing' }, attestation: attestation(3) });
  assert.deepEqual(changed.edit?.command, { ...command, title: 'Packing now' });
  assert.equal(changed.edit?.evidence.quote, text);
  for (const candidate of [
    input,
    { ...input, request: { ...input.request, pending: 'Packing' }, attestation: attestation(2) },
  ]) {
    const refused = await run(candidate);
    assert.equal(refused.edit, undefined);
    assert.ok(refused.ask?.text);
  }
  const named = await run(dialogue('Rename “this proposal” to “Literal node”'));
  assert.deepEqual(named.edit?.command, { type: 'rename', id: 'c', title: 'Literal node' });
  assert.equal(doc.nodes.at(-1)?.title, 'this proposal');
  assert.equal(doc.flow.rev, 3);
});

test('partial, merged and overlapping timestamps never supply a connection direction', () => {
  const said = { ...utterance(cases[0]), text: 'Connect here to there' };
  const first = { text: 'here', from: 300, to: 400 }, second = { text: 'there', from: 1000, to: 1100 };
  for (const words of [
    [{ ...first, about: true as const }, second],
    [{ ...first, text: 'here to there', to: second.to }],
    [first, { ...second, from: first.to - 20 }],
    [first],
  ]) {
    const input = { ...said, words };
    assert.ok(targets(input).every(item => 'options' in item));
    assert.equal(server(input, 'en-US'), 'unclear');
    assert.deepEqual(pointsOf(input).map(({ nodes }) => nodes), [['a'], ['b']]);
  }
});

test('the streaming server checks the direction and revises only a shown proposal', async (t) => {
  let board = doc, modelTurns = 0, modelOps: unknown[] = [];
  const inputs: string[] = [], rules: string[] = [];
  let modelTool: 'propose' | 'confirm' = 'propose';
  const commands: AgentCommand[] = [], toolAnswers: ToolAnswer[] = [];
  const gate = {
    clear() {},
    reading: () => () => {},
    propose(_flow: string, { command }: { command: Exclude<AgentCommand, { type: 'undo' | 'redo' }> }) {
      commands.push(command);
      const count = command.type === 'edit' ? command.ops.length : 1;
      return { ...planCommand(board, command, Array.from({ length: count }, (_, i) => ({
        node: 'fresh_n' + i, edge: 'fresh_e' + i,
      }))), proposal_id: 'p' + commands.length, digest: 'fixture', base_rev: board.flow.rev, reasons: [], tier: 'T1' };
    },
  } as unknown as Submarine;
  const record: TalkRecord = {
    fold: () => ({ n: 0, rev: 0, aside: false, thoughts: false }), wiped: () => -1, past: () => ({ messages: [], turns: [], left: false }),
    note() {}, settled() {},
  };
  t.mock.method(TalkLine, 'open', async (...args: Parameters<typeof TalkLine.open>) => {
    const events = args[4];
    rules.push(args[2]);
    return {
      live: true, answering: false, quiet: async () => {}, close: async () => {},
      async start(text: string, sent: () => void) {
        inputs.push(text);
        modelTurns++;
        sent();
        toolAnswers.push(events.tool(modelTool, modelTool === 'propose' ? { ops: modelOps } : {}));
        events.delta('Fixture reply', 'answer');
        events.over();
      },
    } as unknown as TalkLine;
  });
  const model = 'gpt-6.2-sol';
  const talk = new SubmarineTalk(gate, () => ({ doc: board }), record, {}, model);
  t.after(() => talk.end());
  const base = { session_id: 'session', epoch: 1, consent: SUBMARINE_TALK_SCOPE, model };
  const signal = new AbortController().signal;
  await withLocale('en', () => talk.open(doc.flow.id, base, signal), 'ko-KR');
  async function say(text: string, extras: object = {}, locale: AppLocale = 'en', speech: SpeechLocale = 'ko-KR') {
    const events: TalkEvent[] = [];
    const lines = withLocale(locale, () => talk.say(doc.flow.id, 'fixture', { ...base, text, rev: board.flow.rev, ...extras }, signal), speech);
    await lines.run(event => events.push(event));
    return events;
  }
  function onlyProposal(events: TalkEvent[]) {
    const items = events.filter(event => event.type === 'proposal');
    assert.equal(items.length, 1, JSON.stringify(events));
    assert.ok(events.every(event => event.type !== 'confirm'));
    return items[0];
  }
  const input = utterance(cases[0]);
  input.pointing[1].nodes = ['c'];
  modelOps = [{ op: 'edge.add', from: 'n3', to: 'n1' }];
  assert.equal((await say(input.text, { points: pointsOf(input) })).some(event => event.type === 'proposal'), false);
  assert.match(toolAnswers.at(-1)?.text ?? '', /direction/);
  modelOps = [{ op: 'edge.add', from: 'n1', to: 'n3' }];
  const [start, ...remaining] = input.words!;
  assert.equal((await say(input.text, { points: pointsOf({ ...input, words: [{ ...start, about: true }, ...remaining] }) }))
    .some(event => event.type === 'proposal'), false);
  const valid = onlyProposal(await say(input.text, { points: pointsOf(input) }));
  assert.deepEqual(valid.proposal.ops.flatMap(op => op.op === 'edge.add' ? [[op.edge.source, op.edge.target]] : []), [['a', 'c']]);

  modelOps = [
    { op: 'edge.delete', from: 'n1', to: 'n2' },
    { op: 'node.add', id: 'new1', title: 'Packing' },
    { op: 'edge.add', from: 'n1', to: 'new1' },
    { op: 'edge.add', from: 'new1', to: 'n2' },
  ];
  const open = onlyProposal(await say('Put Packing into the existing line'));
  const previous = commands.at(-1)!;
  const modelTurnsBefore = modelTurns;
  const text = 'Rename the current preview to “Packing now”';
  assert.equal((await say(text, { card: 'wrong' })).some(event => event.type === 'proposal'), false);
  const renamed = onlyProposal(await say(text, { card: open.proposal.proposal_id }));
  assert.equal(modelTurns, modelTurnsBefore);
  assert.notEqual(renamed.proposal.proposal_id, open.proposal.proposal_id);
  const corrected = commands.at(-1)!;
  assert.equal(previous.type, 'edit');
  assert.equal(corrected.type, 'edit');
  assert.deepEqual(corrected.ops, previous.ops.map(op => op.op === 'node.add'
    ? { ...op, node: { ...op.node, title: 'Packing now' } } : op));
  assert.equal(board.flow.rev, 3);
  assert.equal(board.nodes.at(-1)?.title, 'this proposal');
  modelTool = 'confirm';
  const approved = await say('Save', { card: renamed.proposal.proposal_id });
  assert.deepEqual(approved.flatMap(event => event.type === 'confirm' ? [event.proposal_id] : []), [renamed.proposal.proposal_id]);
  assert.equal(board.flow.rev, 3, 'the conversation sends approval instead of applying the edit');

  board = { ...doc, flow: { ...doc.flow, rev: 4 } };
  assert.equal((await say(text, { card: renamed.proposal.proposal_id })).some(event => event.type === 'proposal'), false);
  assert.equal(modelTurns, modelTurnsBefore + 1);

  modelTool = 'propose';
  modelOps = [{ op: 'edge.add', from: 'n1', to: 'n3' }];
  const legacy = [{ how: 'sure', said: '여기서', nodes: ['a'] }, { how: 'sure', said: '저기로 이어 줘', nodes: ['c'] }];
  const guessed = [{ how: 'sure', nodes: ['a'] }, { how: 'sure', nodes: ['c'] }];
  for (const points of [[], legacy, guessed]) {
    const result = onlyProposal(await say('여기서 저기로 이어 줘', { points }, 'ko'));
    assert.deepEqual(result.proposal.ops.flatMap(op => op.op === 'edge.add' ? [[op.edge.source, op.edge.target]] : []), [['a', 'c']]);
  }
  // Only a person who speaks and reads Korean alone leaves the direction to the model.
  modelOps = [{ op: 'edge.add', from: 'n3', to: 'n1' }];
  const spoken = [{ how: 'sure', said: '여기', nodes: ['a'] }, { how: 'sure', said: '저기', nodes: ['c'] }];
  for (const [locale, speech] of [['en', 'ko-KR'], ['ko', 'en-US']] as const) {
    assert.equal((await say('여기서 저기로 이어 줘', { points: spoken }, locale, speech)).some(event => event.type === 'proposal'), false, locale + ' ' + speech);
    modelOps = [{ op: 'edge.add', from: 'n1', to: 'n3' }];
    onlyProposal(await say('여기서 저기로 이어 줘', { points: spoken }, locale, speech));
    modelOps = [{ op: 'edge.add', from: 'n3', to: 'n1' }];
  }
  modelOps = [{ op: 'edge.add', from: 'n1', to: 'n3' }];
  const pending = onlyProposal(await say('이거 “this proposal”에 연결해 줘', {}, 'ko'));
  const shown = { card: pending.proposal.proposal_id };
  modelTool = 'confirm';
  assert.equal((await say("no, don't save", shown)).some(event => event.type === 'confirm'), false);
  assert.match(inputs.at(-1)!, /in English[\s\S]*짧은 맞장구나 칭찬만 있을 때는 부르지 않는다/);
  assert.equal((await say('좋네', shown, 'ko')).some(event => event.type === 'confirm'), true);
  assert.doesNotMatch(inputs.at(-1)!, /^<output-language>/);
  assert.equal(rules.length, 1, 'language switches use rules on the same model thread');
  assert.match(rules[0], /정말 두 가지로 들릴 때만 한 가지를 되묻는다/);
  assert.match(rules[0], /짧은 맞장구나 칭찬도 그 제안을 받아들이는 뜻이면 그렇게 듣는다/);
});

test('a deictic inside an unquoted node title cannot supply the other endpoint', () => {
  const input = utterance(cases[0]);
  const spoken = {
    ...input, text: 'Connect Here Warehouse to there',
    words: [{ text: 'Here', from: 300, to: 400 }, { text: 'there', from: 1000, to: 1100 }],
  };
  assert.deepEqual(pointsOf(spoken).map(({ said }) => said), [undefined, undefined]);
  const titled = { ...doc, nodes: [...doc.nodes, normalizeNode({ id: 'd', title: 'Here Warehouse', kind: 'draft' })] };
  const wider = buildSubmarineGraph(titled);
  const cues = [{ said: 'here', nodes: ['a'], sure: true }, { said: 'there', nodes: ['b'], sure: true }];
  assert.equal(withLocale('en', () => spokenConnection(spoken.text, cues, {
    ...authority, graph: wider, allowed: id => wider.nodes.has(id),
  })), 'unclear');
});

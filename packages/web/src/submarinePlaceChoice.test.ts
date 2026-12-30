import assert from 'node:assert/strict';
import test from 'node:test';
import { recordAnswer, type AgentProposal, type SubmarineContextOption } from '@aflow/core';
import { beginTalk, happened, listed, recordFinal, remember, speechHistory } from './submarineConversation.ts';
import { placeChoice } from './submarinePlaceChoice.ts';
import type { BoardView, Utterance } from './submarineTarget.ts';
import type { Turn } from './submarineTurn.ts';

const board: BoardView = {
  id: 'synthetic-board', rev: 7,
  nodes: [{ id: 'a', title: '접수' }, { id: 'b', title: '조립' }, { id: 'c', title: '기록' }, { id: 'd', title: '포장' }]
    .map(node => ({ ...node, kind: 'draft' })),
  edges: [{ id: 'ab', source: 'a', target: 'b' }, { id: 'bc', source: 'b', target: 'c' }, { id: 'cd', source: 'c', target: 'd' }],
};

const candidates: SubmarineContextOption[] = [
  { number: 1, title: '접수와 조립 사이', target: { kind: 'edge', id: 'ab' } },
  { number: 2, title: '조립과 기록 사이', target: { kind: 'node', id: 'b' } },
  { number: 3, title: '기록과 포장 사이' },
];
const title = '온도 확인';
const question = title + '을 어디에 넣으면 좋을까?';
const second = '두 번째 거';
const above = '아니 그거 말고 그 위에 거';
const model = 'synthetic-model';

function said(text: string, at = 9000): Utterance {
  return { text, board: board.id, from: at, to: at, pointing: [] };
}

function offered(text = question, items = candidates, focus: string[] = []): Turn & { talk: NonNullable<Turn['talk']> } {
  const epoch = 3, rev = board.rev!;
  const initial = beginTalk(board, epoch, 0, model);
  const recorded = recordFinal(initial.dialogue, text, focus, rev);
  const answer = '세 자리가 있습니다.';
  const dialogue = { ...recordAnswer(recorded.dialogue, { to: recorded.to, text: answer, rev }), notes: [] };
  const user = speechHistory({ ...initial, dialogue }, recorded.to);
  const answered = remember(user, 'assistant', answer, ['a', 'b', 'c', 'd'], undefined, undefined, recorded.to);
  return { phase: 'idle', epoch, heard: 1000, say: answer, options: [], recordings: 0,
    talk: { ...listed(answered, items, ['a', 'b', 'c', 'd'], recorded.to), byModel: true, by: { model, elapsedMs: 1 } },
  };
}

const insert = (edge: string, source: string, target: string, name = title) =>
  ({ type: 'insert', edge, source, target, kind: 'draft', title: name });

function preview(choice = second, edge = { edge: 'bc', source: 'b', target: 'c' }): ReturnType<typeof offered> {
  const state = offered(), rev = board.rev!;
  const records = recordFinal(state.talk.dialogue, choice, [], rev, 'settled');
  const from = [state.talk.dialogue.said[0].id, ...records.to];
  const epoch = state.epoch + 1;
  const heard = speechHistory({ ...state.talk, dialogue: records.dialogue }, records.to);
  const talk = { ...heard, at: { ...heard.at, epoch } };
  const proposal: AgentProposal = {
    proposal_id: 'synthetic-card', digest: 'synthetic-digest', tier: 'T1', reasons: [], warnings: [], base_rev: rev,
    summary: '합성 미리보기', targets: { edges: [edge.edge, 'new-edge'], nodes: ['new-node'] },
    ops: [{ op: 'node.add', node: { id: 'new-node', kind: 'draft', title } },
      { op: 'edge.update', id: edge.edge, set: { target: 'new-node' } },
      { op: 'edge.add', edge: { id: 'new-edge', source: 'new-node', target: edge.target } }],
  };
  return { ...state, phase: 'preview', board: board.id, epoch, heard: 9000, proposal, editFrom: from,
    draft: { kind: 'insert', title, line: edge, directed: true },
    talk: { ...remember(talk, 'assistant', '제안 · ' + proposal.summary, proposal.targets.nodes,
      { kind: 'proposed', proposal: proposal.proposal_id, summary: proposal.summary }, rev, from), byModel: false },
  };
}

test('a fresh numbered model answer selects its second directed line and preserves the user title', () => {
  const state = offered();
  const before = structuredClone(state), input = said(second);
  assert.deepEqual(placeChoice(state, input, board), { command: insert('bc', 'b', 'c'), from: ['u1'] });
  assert.deepEqual(state, before);
  assert.equal(input.text, second);
  assert.deepEqual(placeChoice(state, said('3번'), board), { command: insert('cd', 'c', 'd'), from: ['u1'] });
});

test('the title comes from the preceding user utterance, including an explicitly quoted name', () => {
  assert.deepEqual(placeChoice(offered('“A-17 검사”를 어디에 추가하면 좋을까요?'), said(second), board),
    { command: insert('bc', 'b', 'c', 'A-17 검사'), from: ['u1'] });
  for (const prior of ['어디에 넣으면 좋을까?', '뭘 어디에 넣으면 좋을까?', '그걸 어디에 넣으면 좋을까?',
    '치수 검사와 외관 검사를 어디에 넣으면 좋을까?', '치수 검사 2개를 어디에 넣으면 좋을까?', '첫 단계 이름을 바꾸고 검사를 어디에 넣으면 좋을까?']) {
    assert.equal(placeChoice(offered(prior), said(second), board), undefined, prior);
  }
});

test('one relative correction moves the still-open second card to the first offered line', () => {
  const state = preview(), { proposal } = state;
  const before = structuredClone(state);
  assert.deepEqual(placeChoice(state, said(above, 13000), board),
    { command: insert('ab', 'a', 'b'), from: ['u1', 'u3'] });
  assert.deepEqual(state, before);
  assert.equal(state.proposal, proposal);
});

test('the special selection does not intercept multiple choices or another position instruction', () => {
  for (const text of ['두 번째 거랑 세 번째 거', '2번이나 3번', '첫 번째 거 뒤에 확인 넣어 줘',
    '두 번째 거, 세 번째 거', '두 번째 거 말고 세 번째 거', '그 위에 거', '아니 그거 말고 그 위에 거 그리고 저장해']) {
    assert.equal(placeChoice(offered(), said(text), board), undefined, text);
    assert.equal(placeChoice(preview(), said(text, 13000), board), undefined, text);
  }
  assert.equal(placeChoice(preview('첫 번째 거', { edge: 'ab', source: 'a', target: 'b' }), said(above, 13000), board), undefined);
});

test('missing consent, wrong model, missing response evidence, and expired or pre-consent speech are rejected', () => {
  const state = offered(), talk = state.talk;
  for (const altered of [{ ...state, talk: undefined }, { ...state, talk: { ...talk, model: undefined } },
    { ...state, talk: { ...talk, by: { model: 'other', elapsedMs: 1 } } },
    { ...state, talk: { ...talk, byModel: false } },
    { ...state, talk: { ...talk, since: 10000 } },
    { ...state, talk: { ...talk, dialogue: { ...talk.dialogue, answers: [] } } },
    { ...state, talk: { ...talk, dialogue: { ...talk.dialogue, answers: talk.dialogue.answers.map(answer => ({ ...answer, quoted: [] })) } } },
  ]) assert.equal(placeChoice(altered, said(second), board), undefined);
  assert.equal(placeChoice(state, said(second, 13001), board), undefined);
  assert.equal(placeChoice(state, { ...said(second, 12999), to: 13001 }, board), undefined);
  assert.equal(placeChoice(preview(), said(above, 21001), board), undefined);
});

test('board, revision, epoch, interruption, and a more recent answer invalidate the list', () => {
  const state = offered(), talk = state.talk;
  assert.equal(placeChoice(state, said(second), { ...board, id: 'different-board' }), undefined);
  assert.equal(placeChoice(state, { ...said(second), board: 'different-board' }, board), undefined);
  assert.equal(placeChoice(state, said(second), { ...board, rev: 8 }), undefined);
  assert.equal(placeChoice(state, said(second), { ...board, rev: undefined }), undefined);
  assert.equal(placeChoice({ ...state, epoch: state.epoch + 1 }, said(second), board), undefined);
  assert.equal(placeChoice({ ...state, talk: happened(talk, { kind: 'stopped' }) }, said(second), board), undefined);
  assert.equal(placeChoice({ ...state, talk: remember(talk, 'assistant', '다른 답입니다.') }, said(second), board), undefined);
  assert.equal(placeChoice(preview(), said(above, 13000), { ...board, rev: 8 }), undefined);
});

test('both the question and the chosen ordinal must remain in the current ledger', () => {
  for (const state of [offered(), preview()]) for (const source of state.talk.dialogue.said) {
    for (const status of ['withdrawn', 'stopped', 'failed'] as const) {
      const d = state.talk.dialogue;
      const talk = { ...state.talk, dialogue: { ...d, said: d.said.map(turn => turn.id === source.id ? { ...turn, state: status } : turn) } };
      const input = state.proposal ? said(above, 13000) : said(second);
      assert.equal(placeChoice({ ...state, talk }, input, board), undefined, source.id + ' ' + status);
    }
  }
});

test('only exact endpoint titles, model target and a unique directed edge can resolve a choice', () => {
  const altered = (what: Partial<SubmarineContextOption>) => offered(question, candidates.map(item => item.number === 2 ? { ...item, ...what } : item));
  for (const what of [{ title: '조립과 기 사이' }, { title: '기록과 조립 사이' }, { title: '조립부터 기록을 지나' },
    { title: '조립과 기록 사이에 다른 이름 추가' }, { target: { kind: 'node' as const, id: 'c' } },
    { target: { kind: 'edge' as const, id: 'cd' } }, { number: 1 }]) {
    assert.equal(placeChoice(altered(what), said(second), board), undefined, JSON.stringify(what));
  }
  for (const add of [{ id: 'another-bc', source: 'b', target: 'c' }, { id: 'cb', source: 'c', target: 'b' }]) {
    assert.equal(placeChoice(offered(), said(second), { ...board, edges: [...board.edges!, add] }), undefined);
  }
  const reversed = { ...board, edges: board.edges!.map(edge => edge.id === 'bc' ? { ...edge, source: 'c', target: 'b' } : edge) };
  assert.equal(placeChoice(offered(), said(second), reversed), undefined);
  const reusedId = { ...board, edges: [...board.edges!, { id: 'bc', source: 'a', target: 'd' }] };
  assert.equal(placeChoice(offered(), said(second), reusedId), undefined);
  const twin = { ...board, nodes: [...board.nodes, { id: 'twin', title: '기록', kind: 'draft' }] };
  assert.deepEqual(placeChoice(offered(), said(second), twin), { command: insert('bc', 'b', 'c'), from: ['u1'] });
  const twoMatching = { ...twin, edges: [...twin.edges!, { id: 'bt', source: 'b', target: 'twin' }] };
  assert.equal(placeChoice(offered(), said(second), twoMatching), undefined);
  const otherReverse = { ...twin, edges: [...twin.edges!, { id: 'tb', source: 'twin', target: 'b' }] };
  assert.equal(placeChoice(offered(), said(second), otherReverse), undefined);
  const directed = altered({ title: '조립 → 기록' });
  assert.equal(placeChoice(directed, said(second), { ...board, edges: [...board.edges!, { id: 'cb', source: 'c', target: 'b' }] }), undefined);
});

test('current pointing and question focus cannot conflict with the selected line', () => {
  const wrong = { ...said(second), pointing: [{ kind: 'select' as const, board: board.id, from: 8999, to: 9000, nodes: ['d'] }] };
  const right = { ...wrong, pointing: [{ ...wrong.pointing[0], nodes: ['b'] }] };
  assert.equal(placeChoice(offered(), wrong, board), undefined);
  assert.deepEqual(placeChoice(offered(), right, board), { command: insert('bc', 'b', 'c'), from: ['u1'] });
  assert.equal(placeChoice(offered(question, candidates, ['d']), said(second), board), undefined);
  const mixed = { ...right, pointing: [...right.pointing, { ...right.pointing[0], board: 'different-board' }] };
  assert.equal(placeChoice(offered(), mixed, board), undefined);
});

test('correction refuses a different or held preview, missing provenance, or intervening speech', () => {
  const state = preview(), proposal = state.proposal!;
  const next = recordFinal(state.talk.dialogue, '납기는 그대로입니다.', [], board.rev!, 'settled');
  const target = said(above, 13000);
  for (const altered of [
    { ...state, phase: 'retarget' as const }, { ...state, phase: 'applying' as const }, { ...state, localWork: true as const }, { ...state, unsure: true },
    { ...state, proposal: { ...proposal, proposal_id: 'wrong-card' } },
    { ...state, proposal: { ...proposal, base_rev: board.rev! - 1 } },
    { ...state, proposal: { ...proposal, ops: [] } },
    { ...state, editFrom: ['u1', 'some-other-utterance'] },
    { ...state, talk: { ...state.talk, dialogue: next.dialogue } },
    { ...state, talk: happened(state.talk, { kind: 'stopped' }) },
    preview(second, { edge: 'cd', source: 'c', target: 'd' }),
  ]) assert.equal(placeChoice(altered, target, board), undefined);
});

test('correction cannot skip an unresolved adjacent option or accept contradictory pointing', () => {
  const state = preview();
  const events = state.talk.events.map(event => event.kind !== 'listed' ? event :
    { ...event, items: event.items.map(item => item.number !== 1 ? item : { ...item, title: '존재하지 않는 자리' }) });
  assert.equal(placeChoice({ ...state, talk: { ...state.talk, events } }, said(above, 13000), board), undefined);
  const target = { ...said(above, 13000), pointing: [{ kind: 'select' as const, board: board.id, from: 13000, to: 13000, nodes: ['d'] }] };
  assert.equal(placeChoice(state, target, board), undefined);
});

test('the display can append the numbered list while the ledger keeps the original model answer', () => {
  const state = offered(), events = state.talk.events.map(event => event.kind === 'answered'
    ? { ...event, text: event.text + '\n' + candidates.map(item => item.number + '. ' + item.title).join('\n') } : event);
  assert.deepEqual(placeChoice({ ...state, talk: { ...state.talk, events } }, said(second), board),
    { command: insert('bc', 'b', 'c'), from: ['u1'] });
});

test('only the numbers in the shown two-item list count despite an answer that says there are three', () => {
  const state = offered(question, candidates.slice(0, 2));
  assert.deepEqual(placeChoice(state, said(second), board), { command: insert('bc', 'b', 'c'), from: ['u1'] });
  assert.equal(placeChoice(state, said('세 번째 거'), board), undefined);
  const gap = offered(question, [candidates[0], candidates[2]]);
  assert.equal(placeChoice(gap, said(second), board), undefined);
  assert.equal(placeChoice(gap, said('세 번째 거'), board), undefined);
});

test('an ordinal question cannot select an option, even when the displayed text omits the question mark', () => {
  const state = offered();
  for (const mark of ['?', '？']) {
    assert.equal(placeChoice(state, said(second + mark), board), undefined);
    assert.equal(placeChoice(state, { ...said(second), spoken: second + mark }, board), undefined);
    assert.equal(placeChoice(state, { ...said(second + mark), spoken: second }, board), undefined);
  }
  assert.deepEqual(placeChoice(state, said(second + '.'), board), { command: insert('bc', 'b', 'c'), from: ['u1'] });
});

test('a question about the option above cannot replace the preview or supply its original selection evidence', () => {
  const state = preview();
  for (const mark of ['?', '？']) {
    assert.equal(placeChoice(state, said(above + mark, 13000), board), undefined);
    assert.equal(placeChoice(state, { ...said(above, 13000), spoken: above + mark }, board), undefined);
    assert.equal(placeChoice(state, { ...said(above + mark, 13000), spoken: above }, board), undefined);
    assert.equal(placeChoice(preview(second + mark), said(above, 13000), board), undefined);
  }
  assert.deepEqual(placeChoice(state, said(above + '.', 13000), board),
    { command: insert('ab', 'a', 'b'), from: ['u1', 'u3'] });
});

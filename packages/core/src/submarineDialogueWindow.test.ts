import assert from 'node:assert/strict';
import test from 'node:test';
import * as core from './index.ts';
import type { Dialogue } from './submarineDialogue.ts';
import type { DialogueNote, NotedDialogue } from './submarineDialogueNotes.ts';

function said(d: Dialogue, text: string, given: Partial<Parameters<typeof core.recordSaid>[1]> = {}) {
  return core.recordSaid(d, { text, rev: 3, allowed: true, state: 'settled', ...given });
}

test('C05 / H00: opening survives 60 turns and an older related turn is recalled verbatim', () => {
  let d = said(core.beginDialogue('board'), '첫말취소', { state: 'open' });
  d = core.cancelOpen(d, 'cancel');
  d = said(d, '동의전표식', { allowed: false });
  d = said(d, '납기를 줄이고 싶어');
  d = said(d, '외주 업체 일정은 금요일 오후로 잡았어', { nodes: ['outsource'] });
  const wanted = d.said.at(-1)!;
  d = said(d, '철회표식');
  d = core.recordAnswer(d, { to: [d.said.at(-1)!.id], text: '철회답표식', rev: 3 });
  d = core.withdraw(d, d.said.at(-1)!.id);
  d = said(d, '인용 질문', { nodes: ['note'] });
  const local = d.said.at(-1)!.id;
  d = core.recordAnswer(d, { to: [local], text: '로컬본문표식', rev: 3, quoted: ['note'] });
  for (let i = 0; i < 60; i++) d = said(d, '평범한 작업 기록'.repeat(10) + i);
  d = said(d, '그럼 외주 업체 일정은?', { state: 'open' });

  const window = core.selectDialogue(d);
  assert.deepEqual(window.opening, { id: 'u3', text: '납기를 줄이고 싶어' });
  assert.deepEqual(window.now, [d.said.at(-1)]);
  assert.deepEqual(window.before.find(({ id }) => id === wanted.id), wanted);
  assert.ok(window.hidden > 0);
  assert.doesNotMatch(JSON.stringify(window), /첫말취소|동의전표식|철회표식|철회답표식|로컬본문표식/);
});

test('gWhole / the opening tells what was pointed at with it, and never what a cancelled, withdrawn, local or unconsented turn did', () => {
  const unsent: [string, (d: Dialogue) => Dialogue][] = [
    ['cancelled', (d) => core.cancelOpen(said(d, '가린첫말', { state: 'open', nodes: ['secret'] }), 'cancel')],
    ['stopped', (d) => core.cancelOpen(said(d, '가린첫말', { state: 'open', nodes: ['secret'] }), 'stop')],
    ['withdrawn', (d) => core.withdraw(said(d, '가린첫말', { nodes: ['secret'] }), 'u1')],
    ['before consent', (d) => said(d, '가린첫말', { allowed: false, nodes: ['secret'] })],
    ['answered on this Mac', (d) => core.recordAnswer(said(d, '가린첫말', { nodes: ['secret'] }), { to: ['u1'], text: '가린첫말', rev: 3, quoted: ['secret'] })],
  ];
  for (const [name, first] of unsent) {
    let d = first(core.beginDialogue('board'));
    assert.equal(core.selectDialogue(d).opening, undefined, name);
    d = said(d, '이 단계를 줄일까?', { nodes: ['cut'] });
    const opening = d.said.at(-1)!.id;
    d = said(d, '비용은?', { state: 'open' });
    const window = core.selectDialogue(d);
    assert.deepEqual(window.opening, { id: opening, text: '이 단계를 줄일까?', nodes: ['cut'] }, name);
    assert.doesNotMatch(JSON.stringify(window), /secret|가린첫말/, name);
  }
  const local = said(said(core.beginDialogue('board'), '가린첫말', { nodes: ['secret'] }), '비용은?', { state: 'open' });
  assert.deepEqual(core.selectDialogue(local, ['u1']).opening, { id: 'u2', text: '비용은?' });
});

test('A06 / EDGE-W04: 3000 code units or eight turns; preserve the unsent suffix', () => {
  let d = core.beginDialogue('board');
  const long = '첫말' + '가'.repeat(1076) + '질문';
  d = said(d, long, { state: 'open' });
  assert.equal(core.selectDialogue(d).now.map(({ text }) => text).join(''), long);
  for (let i = 0; i < 3; i++) d = said(d, '나'.repeat(800), { state: 'open' });
  const initial = core.selectDialogue(d);
  assert.equal(initial.now.map(({ text }) => text).join('').length, 2680);
  assert.equal(initial.before.length, 0);
  assert.equal(initial.hidden, 0);
  const continued = core.recordAnswer(d, { to: initial.now.map(({ id }) => id), text: '이어서', rev: 3 });
  assert.equal(core.selectDialogue(continued).now[0].text, '나'.repeat(800));

  let queued = core.beginDialogue('board');
  for (let i = 0; i < 10; i++) queued = said(queued, '작업 ' + i, { state: 'open' });
  assert.equal(core.selectDialogue(queued).now.length, 8);
  assert.equal(core.selectDialogue(queued).before.length, 0);
});

test('opening and answers clip without cutting a surrogate pair; answer sources must still be safe', () => {
  let d = said(core.beginDialogue('board'), '가'.repeat(399) + '😀' + '뒤');
  d = core.recordAnswer(d, { to: ['u1'], text: '나'.repeat(399) + '😀' + '뒤', rev: 3 });
  d = said(d, '가려진 말', { allowed: false });
  d = said(d, '현재 질문', { state: 'open' });
  d = { ...d, answers: [...d.answers, { id: 'a5', to: ['u1', 'u3'], text: '섞인답', rev: 3, nodes: [] }] };
  const window = core.selectDialogue(d);
  assert.deepEqual(window.opening, { id: 'u1', text: '가'.repeat(399), cut: true });
  assert.equal(window.before.find(({ id }) => id === 'a2')?.text, '나'.repeat(399));
  assert.doesNotMatch(JSON.stringify(window), /섞인답|가려진 말/);
});

test('old related words are selected by a shared node even without any shared text', () => {
  let d = said(core.beginDialogue('board'), '첫 목표');
  d = said(d, '완전 위탁', { nodes: ['external'] });
  for (let i = 0; i < 4; i++) d = said(d, '나'.repeat(1000));
  d = said(d, '이건 어때?', { state: 'open', nodes: ['external'] });
  assert.ok(core.selectDialogue(d).before.some(({ text }) => text === '완전 위탁'));
});

test('F03 / H00: only grounded notes from the same dialogue survive projection', () => {
  let d = said(core.beginDialogue('board'), '목표는 사흘');
  d = said(d, '비동의표식', { allowed: false });
  d = said(d, '이 문장 인용', { nodes: ['memo'] });
  d = core.recordAnswer(d, { to: ['u3'], text: '본문표식', nodes: ['memo'], rev: 3, quoted: ['memo'] });
  const note = (id: string, from: string[], text: string, basis?: string): DialogueNote =>
    ({ id, from, text, quote: text, state: 'open', kind: 'goal', nodes: [], v: d.v, ...(basis && { basis }) });
  const ledger: NotedDialogue = { ...d, notes: [
    note('n1', ['u1'], '목표는 사흘'),
    note('n2', ['u2'], '비동의메모'), note('n3', ['u1'], '인용메모', 'a4'),
    note('n4', ['u3'], '로컬근거'), note('n5', ['u999'], '미확인근거'),
  ] };
  assert.deepEqual(core.selectDialogueNotes(ledger).map(({ id }) => id), ['n1']);
  assert.deepEqual(core.selectDialogueNotes(core.withdrawWithNotes(ledger, 'u1')), []);
});

test('notes retain all 24 active bodies and the adopted wording after original turns leave the ledger', () => {
  let d = said(core.beginDialogue('board'), '첫 목표');
  d = said(d, '외주도 고려해 줘');
  d = core.recordAnswer(d, { to: ['u2'], text: '검사만 외주 맡깁니다', rev: 3 });
  d = said(d, '그렇게 하자');
  const adopted = core.noteAcceptedDecision({ ...d, notes: [] }, {
    base: d.v, board: d.board, rev: 3, said: 'u4', quote: '그렇게 하자', basis: 'a3', selection: '검사만 외주 맡깁니다',
  }).dialogue.notes[0];
  for (let i = 0; i < 45; i++) d = said(d, '가'.repeat(1000));
  const notes: DialogueNote[] = Array.from({ length: 23 }, (_, i) => ({
    id: 'n' + (i + 10), kind: 'constraint', text: '가'.repeat(160), quote: '가'.repeat(120),
    why: '가'.repeat(160), from: [d.said.at(-i - 1)!.id], state: 'open', v: d.v, nodes: [],
  }));
  const selected = core.selectDialogueNotes({ ...d, notes: [...notes, adopted] });
  assert.equal(selected.length, 24);
  assert.equal(selected.reduce((sum, note) => sum + note.text.length, 0), 23 * 160 + adopted.text.length);
  assert.deepEqual(selected.find(({ id }) => id === adopted.id)?.accepted, adopted.accepted);
  assert.ok(selected.reduce((sum, { text, quote, why, accepted }) =>
    sum + text.length + quote.length + (why?.length ?? 0) + (accepted?.selection.length ?? 0), 0) <= 4000);
});

test('a late answer to the previous bundle can be recalled while later pending words stay out', () => {
  let d = said(core.beginDialogue('board'), '앞 묶음', { state: 'open' });
  d = said(d, '다음 묶음', { state: 'open' });
  d = core.recordAnswer(d, { to: ['u1'], text: '앞 답', rev: 3 });
  assert.deepEqual(core.selectDialogue(d).now.map(({ id }) => id), ['u2']);
  assert.ok(core.selectDialogue(d).before.some(({ text }) => text === '앞 답'));
});

test('an explicitly local turn and its derived notes stay excluded after the local answer ages out', () => {
  let d = said(core.beginDialogue('board'), '사용자가 재인용한 로컬본문', { nodes: ['memo'] });
  d = core.recordAnswer(d, { to: ['u1'], text: '로컬본문', nodes: ['memo'], rev: 3, quoted: ['memo'] });
  const note: DialogueNote = {
    id: 'n1', kind: 'goal', state: 'open', from: ['u1'], text: '로컬본문', quote: '로컬본문', nodes: [], v: d.v,
  };
  for (let i = 0; i < 201; i++) {
    d = said(d, '질문 ' + i);
    d = core.recordAnswer(d, { to: [d.said.at(-1)!.id], text: '별개 답', rev: 3 });
  }
  d = said(d, '현재 질문', { state: 'open' });
  assert.equal(d.said[0].id, 'u1');
  assert.ok(d.answers.every(({ quoted }) => quoted === undefined));
  assert.deepEqual(core.quotedNodes(d), ['memo']);
  assert.doesNotMatch(JSON.stringify(core.selectDialogue(d, ['u1'])), /로컬본문/);
  assert.deepEqual(core.selectDialogueNotes({ ...d, notes: [note] }, ['u1']), []);
});

test('all 24 adopted bodies fit when lengthy assent duplicates do not', () => {
  let d = said(core.beginDialogue('board'), '첫 목표');
  let ledger: NotedDialogue = { ...d, notes: [] };
  for (let i = 0; i < 24; i++) {
    d = said(ledger, '앞 질문 ' + i);
    const subject = '채택한 선택 '.padEnd(158, '가') + String(i).padStart(2, '0');
    d = core.recordAnswer(d, { to: [d.said.at(-1)!.id], text: subject, rev: 3 });
    d = said(d, '채택합니다 '.padEnd(119, '나') + '다');
    const assent = d.said.at(-1)!;
    ledger = core.noteAcceptedDecision({ ...d, notes: ledger.notes }, {
      base: d.v, board: d.board, rev: 3, said: assent.id, quote: assent.text,
      basis: d.answers.at(-1)!.id, selection: subject,
    }).dialogue;
  }
  d = said(ledger, '현재 질문', { state: 'open' });
  const notes = core.selectDialogueNotes({ ...d, notes: ledger.notes });
  assert.equal(notes.length, 24);
  assert.equal(notes.reduce((sum, note) => sum + note.accepted!.selection.length, 0), 3840);
  assert.deepEqual(core.parseSubmarineDialogueRequest({
    ...core.selectDialogue(d), rev: 3, v: d.v, notes, events: [], pairs: [], focus: [], withheld: [],
  }).notes, notes);
  assert.equal(ledger.notes.filter(({ text }) => text.length === 120).length, 24);
});

const routeNodes = Array.from({ length: 13 }, (_, index) => 'step' + index);
for (const [label, nodes] of [
  ['13 distinct nodes', routeNodes],
  ['a repeated node before the limit', [routeNodes[0], ...routeNodes]],
] as const) {
  test('a previous answer with ' + label + ' fits the wire without changing the ledger', () => {
    let d = said(core.beginDialogue('board'), '두 노드 사이에는 뭐가 있어?');
    d = core.recordAnswer(d, { to: ['u1'], text: '열세 노드로 이어집니다.', rev: 3, nodes });
    d = said(d, '그 경로에서 무엇을 개선할까?', { state: 'open' });

    const request = core.parseSubmarineDialogueRequest({
      ...core.selectDialogue(d), rev: 3, v: d.v, notes: [], events: [], pairs: [], focus: [], withheld: [],
    });

    assert.deepEqual(request.before, [{ ...d.answers[0], nodes: routeNodes.slice(0, 12) }]);
    assert.deepEqual(d.answers[0].nodes, nodes);
  });
}

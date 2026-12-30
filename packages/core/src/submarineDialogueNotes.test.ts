import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as core from './index.ts';
import type { NoteOp, NotePatch, NotedDialogue } from './submarineDialogueNotes.ts';

const { applyNotes, noteReceipt, withdrawWithNotes, NOTE_LIMITS } = core;

function start(): NotedDialogue {
  return { ...core.beginDialogue('B1'), notes: [] };
}

function say(d: NotedDialogue, text: string, options: {
  allowed?: boolean;
  rev?: number;
  pending?: boolean;
} = {}) {
  return {
    ...core.recordSaid(d, {
      text,
      rev: options.rev ?? 7,
      allowed: options.allowed ?? true,
      state: options.pending ? 'open' : 'settled',
    }),
    notes: d.notes,
  };
}

function answer(d: NotedDialogue, text: string, quoted?: string[]) {
  const turn = d.said.at(-1)!;
  return { ...core.recordAnswer(d, { to: [turn.id], text, rev: turn.rev, quoted }), notes: d.notes };
}

function add(
  from: string[], text: string, kind: 'goal' | 'constraint' | 'question' = 'goal',
): Extract<NoteOp, { op: 'add' }> {
  return { op: 'add', kind, text, quote: text, from, nodes: [] };
}

function apply(d: NotedDialogue, ...ops: NoteOp[]) {
  return applyNotes(d, { base: d.v, ops });
}

function save(d: NotedDialogue, receipt: string, from: string[], summary = '치수 검사 추가') {
  return noteReceipt(d, { receipt, summary, touched: { nodes: ['n_cut', 'n_weld'], edges: ['e2'] }, from });
}

test('CF-F03: 인용이 없는 변경만 거절하고 나머지는 원문을 보존한다', () => {
  const d = say(start(), '목표는 납기를 닷새에서  사흘로.\n도장은 생략 못 해');
  const { dialogue, refused } = apply(d,
    add(['u1'], '도장 생략으로 원가 절감'),
    add(['u1'], '닷새에서 사흘로'),
    add(['u1'], '도장은 생략 못 해', 'constraint'),
    add(['u1'], '도장은 생략 못해', 'constraint'),
  );
  assert.deepEqual(refused, [{ index: 0, why: 'quote' }, { index: 3, why: 'quote' }]);
  assert.deepEqual(dialogue.notes.map(({ quote }) => quote), ['닷새에서  사흘로', '도장은 생략 못 해']);
  assert.deepEqual(d.notes, []);
  assert.equal(dialogue.v, d.v + 1);
});

test('CF-F03: 실제 인용을 붙여도 발화에 없는 본문과 이유는 적지 않는다', () => {
  const d = say(start(), '납기를 닷새에서 사흘로 줄여. 도장은 생략 못 해. 고객 요구야.');
  const { dialogue, refused } = apply(d,
    { op: 'add', kind: 'goal', from: ['u1'], quote: '납기를 닷새에서 사흘로', text: '도장 생략으로 원가 절감', nodes: [] },
    { op: 'add', kind: 'constraint', from: ['u1'], quote: '도장은 생략 못 해', text: '도장은 생략 못 해', why: '도장기는 고장 났어', nodes: [] },
    { op: 'add', kind: 'constraint', from: ['u1'], quote: '도장은 생략 못 해', text: '도장은 생략 못 해', why: '고객 요구야', nodes: [] },
  );
  assert.deepEqual(refused, [{ index: 0, why: 'quote' }, { index: 1, why: 'quote' }]);
  assert.equal(dialogue.notes[0]?.why, '고객 요구야');
  assert.equal(apply(d, add([], '도장은 생략 못 해')).refused[0]?.why, 'quote');
});

test('CF-B02: 5T가 3T를 대체하고 3T 원문과 이전 메모가 남는다', () => {
  const first = say(start(), '판재가 3T라서 절단은 금방 끝나');
  const withNote = apply(first, add(['u1'], '3T', 'constraint')).dialogue;
  const d = say(withNote, '아니다, 3T가 아니라 5T야');
  const old = d.notes[0]!;
  const correction: NoteOp = { op: 'replace', note: old.id, text: '5T', quote: '5T야', from: ['u2'], nodes: [] };
  const corrected = apply(d, correction);
  assert.deepEqual(corrected.refused, []);
  assert.deepEqual(corrected.dialogue.notes.map(({ text, state, replaces }) => [text, state, replaces]), [
    ['3T', 'replaced', undefined], ['5T', 'open', old.id],
  ]);
  assert.deepEqual(corrected.dialogue.said, d.said);
  assert.deepEqual(applyNotes(corrected.dialogue, { base: d.v, ops: [correction] }), {
    dialogue: corrected.dialogue, refused: [{ index: 0, why: 'stale' }],
  });
  assert.equal(apply(corrected.dialogue, correction).refused[0]?.why, 'gone');
});

test('정정 뒤 도착한 옛 목표 변경은 같은 보드에서도 stale이다', () => {
  const first = say(start(), '목표는 4일');
  const oldPatch: NotePatch = { base: first.v, ops: [add(['u1'], '목표는 4일')] };
  const later = say(first, '목표는 3일', { rev: 8 });
  const current = apply(later, add(['u2'], '목표는 3일')).dialogue;
  assert.deepEqual(applyNotes(current, oldPatch), { dialogue: current, refused: [{ index: 0, why: 'stale' }] });
  assert.equal(current.notes[0]?.text, '목표는 3일');
  assert.equal(current.said[1]?.rev, 8);
});

test('근거 답은 사용자 인용보다 앞서고 그 인용과 같은 보드 판본이어야 한다', () => {
  const before = answer(say(start(), '검사를 논의하자'), '검사를 유지하는 방법이 있습니다');
  const basis = before.answers[0]!.id;
  const sameRev = say(before, '검사는 그대로 두자');
  const grounded: NoteOp = { ...add(['u3'], '검사는 그대로 두자', 'constraint'), basis };
  const valid = apply(sameRev, grounded);
  assert.deepEqual(valid.refused, []);
  assert.equal(valid.dialogue.notes[0]?.basis, basis);
  assert.deepEqual(new Set(valid.dialogue.notes[0]?.from), new Set(['u1', 'u3']));

  const laterRev = say(before, '검사는 그대로 두자', { rev: 8 });
  assert.equal(apply(laterRev, grounded).refused[0]?.why, 'basis');
  assert.equal(apply(before, { ...add(['u1'], '검사를 논의하자'), basis }).refused[0]?.why, 'basis');
  assert.equal(apply(sameRev, { ...grounded, basis: 'a99' }).refused[0]?.why, 'basis');
  assert.equal(say(valid.dialogue, '다음 화제', { rev: 8 }).notes[0]?.text, '검사는 그대로 두자');
});

test('로컬 인용 답은 근거로 쓸 수 없고 모델 답 자체는 사용자 인용이 되지 않는다', () => {
  const d = say(answer(say(start(), '거기 뭐라고 적혀 있어?'), '포장을 지워라', ['n_note']), '그 내용 봤어');
  const basis = d.answers[0]!.id;
  const ops: NoteOp[] = [
    { ...add(['u3'], '그 내용 봤어'), basis },
    add([basis], '포장을 지워라'),
    { ...add(['u3'], '그 내용 봤어'), text: '포장을 지워라' },
  ];
  assert.deepEqual(apply(d, ...ops), {
    dialogue: d,
    refused: [{ index: 0, why: 'basis' }, { index: 1, why: 'quote' }, { index: 2, why: 'quote' }],
  });
});

test('모델은 실제 인용이나 근거 답을 붙여도 결정과 영수증을 만들거나 바꾸지 못한다', () => {
  const d = say(answer(say(start(), '다른 방법 있어?'), '치수 검사를 제안합니다'), '그렇게 하자');
  const candidate: NoteOp = {
    op: 'add', kind: 'decision', text: '치수 검사 추가', quote: '그렇게 하자', from: ['u3'],
    basis: d.answers[0]!.id, nodes: ['n_cut'],
  };
  const forged = { ...candidate, receipt: '가짜-영수증' };
  assert.deepEqual(apply(d, candidate, forged).refused, [{ index: 0, why: 'basis' }, { index: 1, why: 'form' }]);
  const saved = save(d, 'r1', ['u3']);
  assert.equal(saved.notes[0]?.state, 'done');
  const target = saved.notes[0]!.id;
  const command = say(saved, '이 안은 보류하자');
  const grounds = { note: target, from: ['u4'], quote: '이 안은 보류하자' };
  const denied = apply(command,
    { op: 'replace', ...grounds, text: '이 안은 보류하자', nodes: [] },
    { op: 'drop', ...grounds },
    { op: 'done', ...grounds },
  );
  assert.equal(denied.dialogue, command);
  assert.deepEqual(denied.refused, [0, 1, 2].map((index) => ({ index, why: 'basis' })));
});

test('CF-C05: 편집 영수증 넷을 받아도 처음 목적과 원문을 유지한다', () => {
  const first = say(start(), '출하하고 나서 불량이 잡히는 걸 없애고 싶어. 이번 달 목표야');
  let d = apply(first, add(['u1'], '불량이 잡히는 걸 없애고 싶어')).dialogue;
  const edits = ['봉인 확인', '치수 확인', '재용접', '자재 확인'];
  for (const [index, name] of edits.entries()) {
    d = say(d, name + ' 추가해 줘', { rev: 7 + index });
    d = save(d, 'r' + index, [d.said.at(-1)!.id], name);
  }
  assert.equal(d.said[0]?.text, first.said[0]?.text);
  assert.equal(d.notes[0]?.kind, 'goal');
  assert.equal(d.notes[0]?.state, 'open');
  assert.deepEqual(d.notes.slice(1).map(({ receipt, text }) => [receipt, text]), edits.map((text, i) => ['r' + i, text]));
});

test('CF-G01: 영수증을 받아야 결정이 생기고 되돌리면 해당 결정만 내려간다', () => {
  const before = answer(say(start(), '검사에서야 걸려서 재작업이 많아'), '절단 뒤에 치수 검사를 둘 수 있습니다');
  const d = say(before, '아까 말한 치수 검사를 절단 다음에 넣자');
  assert.deepEqual(d.notes, []);
  const saved = save(d, 'r1', ['u3', 'u1']);
  assert.deepEqual(saved.notes.map(({ kind, state, receipt, quote, nodes }) => ({ kind, state, receipt, quote, nodes })), [
    { kind: 'decision', state: 'done', receipt: 'r1', quote: '아까 말한 치수 검사를 절단 다음에 넣자', nodes: ['n_cut', 'n_weld'] },
  ]);
  assert.deepEqual(new Set(saved.notes[0]?.from), new Set(['u1', 'u3']));
  assert.equal(save(saved, 'r1', ['u3']), saved);
  const undo = (now: NotedDialogue, receipt: string) => noteReceipt(now, {
    receipt, undone: true, summary: '', touched: { nodes: [], edges: [] }, from: [],
  });
  assert.equal(undo(saved, 'unknown'), saved);
  const alsoSaved = save(saved, 'r2', ['u3']);
  const undone = undo(alsoSaved, 'r1');
  assert.deepEqual(undone.notes.map(({ state }) => state), ['dropped', 'done']);
  assert.equal(undo(undone, 'r1'), undone);
  assert.equal(save(undone, 'r1', ['u3']), undone);
});

test('철회는 발화, 답, 의존 메모를 없애고 독립한 메모는 보호한다', () => {
  const before = answer(say(start(), '비공개가 될 재작업 이유'), '관련 답');
  const second = say(before, '검사는 그대로 두자');
  const noted = apply(second,
    add(['u1'], '비공개가 될 재작업 이유'),
    { ...add(['u3'], '검사는 그대로 두자', 'constraint'), basis: before.answers[0]!.id },
    add(['u3'], '검사는 그대로 두자', 'goal'),
  ).dialogue;
  const saved = save(noted, 'r1', ['u1', 'u3']);
  const withdrawn = withdrawWithNotes(saved, 'u1');
  assert.equal(withdrawn.v, saved.v + 1);
  assert.deepEqual(withdrawn.notes.map(({ state }) => state), ['dropped', 'dropped', 'open', 'dropped']);
  assert.equal(withdrawn.notes[2], saved.notes[2]);
  assert.deepEqual(withdrawn.answers, []);
  assert.equal(withdrawn.said[0]?.state, 'withdrawn');
  assert.ok(!JSON.stringify(withdrawn).includes('비공개가 될 재작업 이유'));
  assert.equal(withdrawWithNotes(withdrawn, 'u1'), withdrawn);
  assert.equal(apply(withdrawn, add(['u1'], '비공개가 될 재작업 이유')).refused[0]?.why, 'quote');
});

test('보존 상한으로 발화와 근거 답이 밀려도 인용은 남고 명시적 철회는 적용된다', () => {
  const first = say(start(), '보존할 첫 발화');
  const before = answer(say(first, '이전 노트의 이유'), '관련 답');
  const cited = say(before, '그렇게 정리하자');
  let d = apply(cited, { ...add(['u4'], '그렇게 정리하자'), basis: 'a3' }).dialogue;
  for (let index = 0; index <= core.DIALOGUE_LIMITS.kept; index++) {
    d = answer(say(d, '나중 발화 ' + index), '나중 답 ' + index);
  }
  assert.ok(!d.said.some(({ id }) => id === 'u2'));
  assert.ok(!d.answers.some(({ id }) => id === 'a3'));
  assert.equal(d.notes[0]?.quote, '그렇게 정리하자');
  const withdrawn = withdrawWithNotes(d, 'u2');
  assert.equal(withdrawn.notes[0]?.state, 'dropped');
  assert.equal(withdrawn.notes[0]?.quote, '');
  assert.equal(withdrawn.v, d.v + 1);
});

test('동의 전·취소·중지·아직 열린 발화는 메모와 영수증의 근거로 사용할 수 없다', () => {
  for (const cause of ['cancel', 'stop'] as const) {
    const beforeConsent = say(start(), '동의 전 비밀', { allowed: false });
    const pending = say(beforeConsent, '멈춘 발화', { pending: true });
    const stopped = { ...core.cancelOpen(pending, cause), notes: [] };
    assert.equal(apply(pending, add(['u2'], '멈춘 발화')).refused[0]?.why, 'quote');

    const active = say(stopped, '같은 말에 있는 유효한 이유');
    const result = apply(active,
      add(['u1'], '동의 전 비밀'),
      add(['u2'], '멈춘 발화'),
      add(['u3', 'u2'], '유효한 이유'),
    );
    assert.equal(result.dialogue, active);
    assert.deepEqual(result.refused, [0, 1, 2].map((index) => ({ index, why: 'quote' })));
    assert.equal(save(active, 'r1', ['u1']), active);
    assert.equal(save(active, 'r1', ['u2', 'u3']), active);
  }
});

test('실패한 말은 남고 중지한 새 묶음이 앞서 세운 목표를 지우지 않는다', () => {
  const d = say(start(), '실패했어도 사용자 목표는 보존해', { pending: true });
  const patch = { base: d.v, ops: [add(['u1'], '사용자 목표는 보존해')] };
  const failed = { ...core.failAnswer(d), notes: d.notes };
  assert.equal(applyNotes(failed, patch).refused[0]?.why, 'stale');
  const remembered = apply(failed, ...patch.ops).dialogue;
  assert.equal(remembered.said[0]?.state, 'failed');
  assert.equal(remembered.notes[0]?.quote, '사용자 목표는 보존해');
  const later = say(remembered, '중지될 변경', { pending: true });
  const stopped = { ...core.cancelOpen(later, 'stop'), notes: later.notes };
  assert.equal(apply(stopped, add(['u2'], '중지될 변경')).dialogue, stopped);
  assert.equal(stopped.notes[0], remembered.notes[0]);
});

test('동의 종료나 보드 전환으로 빈 대화를 열면 이전 인용이나 변경안은 남지 않는다', () => {
  const d = say(start(), '이번 동의의 말');
  const patch = { base: d.v, ops: [add(['u1'], '이번 동의의 말')] };
  const noted = applyNotes(d, patch).dialogue;
  assert.equal(noted.notes.length, 1);
  for (const board of ['B1', 'B2']) {
    const fresh = { ...core.beginDialogue(board), notes: [] };
    assert.equal(applyNotes(fresh, patch).refused[0]?.why, 'stale');
    assert.equal(apply(fresh, ...patch.ops).refused[0]?.why, 'quote');
    assert.deepEqual(fresh.said, []);
    assert.deepEqual(fresh.answers, []);
    assert.deepEqual(fresh.notes, []);
  }
});

test('24개가 유효하면 새 메모와 영수증은 기존 메모를 밀어내지 않는다', () => {
  let d = start();
  for (let index = 0; index < 24; index++) {
    const text = '목표 ' + index;
    d = say(d, text);
    d = apply(d, add([d.said.at(-1)!.id], text)).dialogue;
  }
  assert.equal(NOTE_LIMITS.notes, 24);
  assert.equal(d.notes.length, 24);
  const newTurn = say(d, '다른 목표');
  const from = [newTurn.said.at(-1)!.id];
  const full = apply(newTurn, add(from, '다른 목표'));
  assert.deepEqual(full, { dialogue: newTurn, refused: [{ index: 0, why: 'full' }] });
  assert.equal(save(newTurn, 'r1', from), newTurn);

  const dropped = apply(newTurn, { op: 'drop', note: d.notes[0]!.id, from, quote: '다른 목표' }).dialogue;
  const used = apply(dropped, add(from, '다른 목표')).dialogue;
  assert.equal(used.notes.length, 24);
  assert.deepEqual(used.notes.slice(0, 23), newTurn.notes.slice(1));
  assert.equal(used.notes.at(-1)?.text, '다른 목표');
});

test('활성 질문을 끝낼 때 본문 인용과 새 근거를 보존한다', () => {
  const open = say(start(), '검수는 언제야?');
  const noted = apply(open, add(['u1'], '검수는 언제야?', 'question')).dialogue;
  const closed = say(noted, '검수 시각은 확인했어');
  const op: NoteOp = { op: 'done', note: closed.notes[0]!.id, from: ['u2'], quote: '검수 시각은 확인했어' };
  const result = apply(closed, op);
  assert.deepEqual(result.refused, []);
  const note = result.dialogue.notes[0]!;
  assert.equal(note.state, 'done');
  assert.equal(note.quote, '검수는 언제야?');
  assert.deepEqual(new Set(note.from), new Set(['u1', 'u2']));
  assert.equal(withdrawWithNotes(result.dialogue, 'u2').notes[0]?.state, 'dropped');
});

test('형식이 틀린 항목, 가짜 대상, 한도 초과를 무시하고 유효한 항목은 기록한다', () => {
  const d = say(start(), '10.5일 [목표] + 표기');
  const valid = add(['u1'], '10.5일 [목표] + 표기');
  const corrupt = [null, { ...valid, text: '가'.repeat(161) }, { ...valid, why: '가'.repeat(161) },
    { ...valid, nodes: Array(7).fill('n1') }, { ...valid, quote: '가'.repeat(121) },
    { op: 'drop', note: 'n999', from: ['u1'], quote: '목표' }, valid] as NoteOp[];
  const tooMany = apply(d, ...corrupt);
  assert.equal(tooMany.dialogue, d);
  assert.deepEqual(tooMany.refused, [{ index: 0, why: 'form' }]);
  const mixed = apply(d, ...corrupt.slice(0, 4), ...corrupt.slice(5));
  assert.deepEqual(mixed.refused, [
    { index: 0, why: 'form' }, { index: 1, why: 'form' }, { index: 2, why: 'form' },
    { index: 3, why: 'form' }, { index: 4, why: 'gone' },
  ]);
  assert.equal(mixed.dialogue.notes[0]?.quote, '10.5일 [목표] + 표기');
  assert.equal(apply(d, corrupt[4]!).refused[0]?.why, 'form');
});

function adoption() {
  const prior = answer(say(start(), '대안을 알려 줘'), '검사를  유지합시다. 혹은 일정을 바꿉시다.');
  const d = say(prior, '그렇게  하자');
  const acceptance: core.DialogueDecisionAcceptance = {
    base: d.v, board: d.board, rev: 7, said: 'u3', quote: '그렇게 하자',
    basis: 'a2', selection: '검사를 유지합시다.',
  };
  return { d, acceptance };
}

test('사용자가 명시적으로 채택한 답의 선택 구절을 보드 저장과 별도의 결정으로 남긴다', () => {
  const { d, acceptance } = adoption();
  const modelOp = {
    op: 'add', kind: 'decision', text: '그렇게 하자', quote: '그렇게 하자',
    basis: acceptance.basis, from: [acceptance.said], nodes: [],
  } as const;
  const modelDecision: NoteOp = { ...modelOp, from: [...modelOp.from], nodes: [] };
  assert.equal(apply(d, modelDecision).refused[0]?.why, 'basis');
  assert.equal(apply(d, { ...modelDecision, accepted: { said: 'u3', selection: '검사를 유지합시다.' } } as NoteOp)
    .refused[0]?.why, 'form');

  const result = core.noteAcceptedDecision(d, acceptance);
  assert.equal(result.refused, undefined);
  const adopted = result.dialogue;
  const decision = adopted.notes[0]!;
  assert.equal(adopted.v, d.v + 1);
  assert.deepEqual(adopted.said, d.said);
  assert.deepEqual(adopted.answers, d.answers);
  assert.equal(decision.kind, 'decision');
  assert.equal(decision.state, 'open');
  assert.equal(decision.text, '그렇게  하자');
  assert.equal(decision.quote, '그렇게  하자');
  assert.deepEqual(decision.from, ['u1', 'u3']);
  assert.equal(decision.basis, 'a2');
  assert.deepEqual(decision.accepted, { said: 'u3', selection: '검사를  유지합시다.' });
  assert.equal(decision.receipt, undefined);
  assert.deepEqual(core.noteAcceptedDecision(adopted, { ...acceptance, base: adopted.v }), { dialogue: adopted });
  const other = { ...acceptance, base: adopted.v, selection: '일정을 바꿉시다.' };
  assert.deepEqual(core.noteAcceptedDecision(adopted, other), { dialogue: adopted, refused: 'stale' });

  const next = say(adopted, '이전 선택을 다시 봐');
  assert.equal(apply(next, {
    op: 'drop', note: decision.id, from: [next.said.at(-1)!.id], quote: '이전 선택을 다시 봐',
  }).refused[0]?.why, 'basis');
  const saved = save(adopted, 'r1', ['u3']);
  const undone = noteReceipt(saved, {
    receipt: 'r1', undone: true, summary: '', touched: { nodes: [], edges: [] }, from: [],
  });
  assert.equal(undone.notes[0], decision);
  assert.equal(undone.notes[1]?.state, 'dropped');
});

test('사용자 원문과 실제 답에 없는 구절 및 가짜 영수증을 거절한다', () => {
  const { d, acceptance } = adoption();
  const forgedText = { ...acceptance, text: '가짜 본문' };
  const forgedReceipt = { ...acceptance, receipt: '가짜 영수증' };
  const attempts = [
    [{ ...acceptance, quote: '검사를 생략하자' }, 'quote'],
    [{ ...acceptance, selection: '검사를 생략합시다.' }, 'basis'],
    [{ ...acceptance, basis: 'a888' }, 'basis'],
    [{ ...acceptance, basis: 'u1' }, 'basis'],
    [forgedText, 'form'],
    [forgedReceipt, 'form'],
  ] as const;
  for (const [given, refused] of attempts) {
    assert.deepEqual(core.noteAcceptedDecision(d, given), { dialogue: d, refused });
  }
  assert.deepEqual(d.notes, []);
});

test('채택은 현재 원장·보드 판본과 같은 앞 답 하나에 묶인다', () => {
  const { d, acceptance } = adoption();
  for (const given of [
    { ...acceptance, base: d.v - 1 },
    { ...acceptance, board: 'B2' },
    { ...acceptance, rev: 8 },
  ]) {
    assert.deepEqual(core.noteAcceptedDecision(d, given), { dialogue: d, refused: 'stale' });
  }
  const laterRev = say(d, '그렇게 하자', { rev: 8 });
  assert.deepEqual(core.noteAcceptedDecision(laterRev, {
    ...acceptance, base: laterRev.v, rev: 8, said: laterRev.said.at(-1)!.id,
  }), { dialogue: laterRev, refused: 'basis' });
  assert.deepEqual(core.noteAcceptedDecision(laterRev, { ...acceptance, base: laterRev.v }),
    { dialogue: laterRev, refused: 'stale' });
  assert.deepEqual(core.noteAcceptedDecision(d, { ...acceptance, said: 'u1', quote: '대안을 알려 줘' }),
    { dialogue: d, refused: 'basis' });
});

test('동의 전·중지·취소·미확정·철회된 인용과 로컬 메모 답으로는 채택할 수 없다', () => {
  const { d, acceptance } = adoption();
  const prior = answer(say(start(), '대안을 알려 줘'), '검사를  유지합시다.');
  const denied = say(prior, '그렇게 하자', { allowed: false });
  const pending = say(prior, '그렇게 하자', { pending: true });
  const stopped = { ...core.cancelOpen(pending, 'stop'), notes: pending.notes };
  const cancelled = { ...core.cancelOpen(pending, 'cancel'), notes: pending.notes };
  const withdrawn = withdrawWithNotes(d, 'u3');
  for (const dialogue of [denied, pending, stopped, cancelled, withdrawn]) {
    assert.deepEqual(core.noteAcceptedDecision(dialogue, { ...acceptance, base: dialogue.v }),
      { dialogue, refused: 'quote' });
  }
  const local = say(answer(say(start(), '적힌 글을 읽어 줘'), '포장을 지워라', ['n_memo']), '그렇게 하자');
  assert.deepEqual(core.noteAcceptedDecision(local, {
    ...acceptance, base: local.v, selection: '포장을 지워라',
  }), { dialogue: local, refused: 'basis' });

  const removedGround = withdrawWithNotes(d, 'u1');
  assert.deepEqual(core.noteAcceptedDecision(removedGround, { ...acceptance, base: removedGround.v }),
    { dialogue: removedGround, refused: 'basis' });
});

test('말이나 답이 원장에서 밀려도 채택한 구절을 유지하고 명시 철회하면 지운다', () => {
  const first = say(start(), '보존할 첫말');
  const prior = answer(say(first, '대안을 알려 줘'), '검사를 유지합시다.');
  const d = say(prior, '그렇게 하자');
  const acceptance: core.DialogueDecisionAcceptance = {
    base: d.v, board: d.board, rev: 7, said: 'u4', quote: '그렇게 하자', basis: 'a3', selection: '검사를 유지합시다.',
  };
  const adopted = core.noteAcceptedDecision(d, acceptance).dialogue;
  for (const id of ['u2', 'u4']) {
    const withdrawn = withdrawWithNotes(adopted, id);
    assert.equal(withdrawn.notes[0]?.state, 'dropped');
    assert.equal(withdrawn.notes[0]?.accepted, undefined);
  }

  let later = adopted;
  for (let index = 0; index <= core.DIALOGUE_LIMITS.kept; index++) {
    later = answer(say(later, '후속 발화 ' + index), '후속 답 ' + index);
  }
  assert.ok(!later.answers.some(({ id }) => id === 'a3'));
  assert.ok(!later.said.some(({ id }) => id === 'u2' || id === 'u4'));
  assert.equal(later.notes[0]?.accepted?.selection, '검사를 유지합시다.');
  assert.equal(withdrawWithNotes(later, 'u2').notes[0]?.accepted, undefined);
  assert.equal(withdrawWithNotes(later, 'u4').notes[0]?.state, 'dropped');
});

test('대화 결정도 24칸의 유효 메모를 밀어내지 않는다', () => {
  let { d, acceptance } = adoption();
  for (let index = 0; index < NOTE_LIMITS.notes; index++) {
    const text = '합성 목표 ' + index;
    d = say(d, text);
    d = apply(d, add([d.said.at(-1)!.id], text)).dialogue;
  }
  const full = core.noteAcceptedDecision(d, { ...acceptance, base: d.v });
  assert.deepEqual(full, { dialogue: d, refused: 'full' });
  assert.equal(d.notes.length, 24);
  d = withdrawWithNotes(d, d.said.at(-1)!.id);
  const stored = core.noteAcceptedDecision(d, { ...acceptance, base: d.v }).dialogue;
  assert.equal(stored.notes.length, 24);
  assert.equal(stored.notes.at(-1)?.accepted?.said, acceptance.said);
});

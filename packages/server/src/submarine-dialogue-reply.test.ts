import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  beginDialogue, normalizeNode, parseSubmarineContextRequest, parseSubmarineDialogueRequest, recordAnswer, recordSaid, selectDialogue,
  type FlowDoc, type SubmarineDialogueRequest,
} from '@aflow/core';
import { reasonSubmarine, type AskModel } from './submarine-context.ts';
import { converseSubmarine, type DialogueInput } from './submarine-dialogue.ts';

const doc: FlowDoc = {
  flow: { id: 'fixture-board', title: '공정', layout: 'LR', rev: 7, created_at: '', updated_at: '', mode: 'concept', arrange: 'free' },
  nodes: [['cut', '절단'], ['weld', '용접'], ['check', '검수'], ['paint', '도장']].map(([id, title]) => normalizeNode({ id, title, kind: 'draft' })),
  edges: [['line1', 'cut', 'weld'], ['line2', 'weld', 'check'], ['line3', 'check', 'paint']].map(([id, source, target]) => ({ id, source, target, label: '' })),
};
const turn = (id: string, text: string) => ({ id, text, nodes: [], rev: 7, allowed: true, state: 'open' as const });
const opinion = '작업물의 치수를 먼저 맞추면 재작업을 줄일 수 있습니다.';
const reply = (more: Record<string, unknown> = {}) =>
  ({ acts: [], say: [{ kind: 'opinion', text: opinion, about: [] }], facts: [], options: [], edit: null, ask: null, restore: null, memory: [], ...more });
const ato = (id: string, act: string, quote: string, target?: string) => ({ id, act, quote, ...(target && { target }) });
const command = '절단 다음에 치수 검사 넣어 줘';
const edit = (quote = command, alias = '@n1') => ({
  refs: [{ as: 'r1', by: 'board', said: '절단', id: alias }],
  steps: [{ do: 'add', kind: 'draft', said: command, title: '치수 검사', where: 'after', of: 'r1' }],
  excluded: [], evidence: { quote },
});
const fixture = (text = command, extra: Partial<SubmarineDialogueRequest> = {}, board = doc,
  attestation?: DialogueInput['attestation']) => {
  const req = parseSubmarineDialogueRequest({
    rev: 7, v: 20, now: [turn('u9', text)], before: [], hidden: 0, notes: [], events: [], pairs: [], focus: [], withheld: [], ...extra,
  });
  let current = board;
  let active = true;
  const controller = new AbortController();
  const input: DialogueInput = {
    doc: board, request: req, signal: controller.signal, now: () => current,
    consent: { scope: 3, model: 'fixture', active: () => active }, attestation,
  };
  const calls: Parameters<AskModel>[] = [];
  const run = (...answers: (string | Record<string, unknown> | (() => Record<string, unknown>))[]) =>
    converseSubmarine(input, async (...args) => {
      const answer = answers[calls.length];
      calls.push(args);
      assert.ok(answer, '허용된 모의 모델 호출 수를 넘겼습니다.');
      const result = typeof answer === 'function' ? answer() : answer;
      return { text: typeof result === 'string' ? result : JSON.stringify(result), model: 'fixture', elapsedMs: 2 };
    });
  return { run, calls, change(next: FlowDoc) { current = next; }, revoke() { active = false; }, controller };
};

test('현행 RP-19와 RP-20은 명령용 참조를 상담에 요구해 설명을 지운다', async () => {
  const text = '아니 이 앞쪽 말이야';
  const history = [{ role: 'user' as const, text: '이 공정은 왜?', focus: ['weld'] }];
  for (const refs of [
    [{ as: 'r1', said: '이 앞쪽', by: 'board', id: '@n1', beside: null }],
    [{ as: 'r1', said: '이 공정', by: 'pointed', nth: 1 }, { as: 'r2', said: '이 앞쪽', by: 'neighbor', of: 'r1', side: 'before', hops: 1 }],
  ]) {
    const answer = await reasonSubmarine({ doc, request: { rev: 7, text, focus: ['weld'], history }, signal: new AbortController().signal },
      async () => ({ text: JSON.stringify({ act: 'answer', text: opinion, refs }), model: 'fixture', elapsedMs: 2 }));
    assert.doesNotMatch(answer.text, new RegExp(opinion));
    assert.match(answer.text, /찾지 못|어느/);
  }
});

test('RP-19·20 / CF-D04·10 지칭을 이름으로 검사하지 않고 질문과 정정의 가정을 보존한다', async () => {
  const text = '아니 이 앞쪽 말이야';
  const later = fixture(text, { focus: ['weld'], before: [{ ...turn('u4', '이 공정은 왜?'), state: 'answered' }],
    pairs: [{ turn: 'u9', said: '이 앞쪽', nodes: ['weld'], how: 'hover', sure: false }] });
  const result = await later.run(reply({
    acts: [ato('u9', 'correct', '이 앞쪽', 'u4')],
    say: [{ kind: 'assumption', text: '이 앞쪽을 절단으로 보고 답합니다. ' + opinion, about: ['@n1'] }],
  }));
  assert.equal(result.say[0].kind, 'assumption');
  assert.equal(result.say[0].text, '이 앞쪽을 절단으로 보고 답합니다. ' + opinion);
  assert.deepEqual(result.acts, [{ id: 'u9', act: 'correct', quote: '이 앞쪽', target: 'u4' }]);
  assert.equal(result.ask, undefined);
  const first = fixture('이 공정은 왜 필요한가요?');
  const question = await first.run(reply({
    acts: [ato('u9', 'question', '이 공정은 왜 필요한가요?')],
    say: [{ kind: 'assumption', text: '이 공정을 용접으로 보고 답합니다. ' + opinion, about: ['@n2'] }],
  }));
  assert.equal(question.say[0].text, '이 공정을 용접으로 보고 답합니다. ' + opinion);
});

test('RP-22~25 / CF-D09·F08 맞는 이유는 남기고 어긋난 문장만 보드 사실로 교체한다', async () => {
  const clauses = [
    '앞 단계인 ‘절단’에서 치수가 정해져야 ‘용접’을 할 수 있습니다.',
    '절단이 끝나야 용접으로 넘어갈 수 있습니다.',
    '‘절단’이 끝나야 ‘용접’으로 넘어갈 수 있습니다.',
    '‘용접’ 다음은 ‘도장’입니다.',
    '‘도장’ 다음은 ‘세척’입니다.',
  ];
  const f = fixture('이 앞쪽은 어떤 공정인가요?', { focus: ['cut'] });
  const result = await f.run(reply({
    say: [{ kind: 'opinion', text: [...clauses, opinion].join(' '), about: ['@n1'] }],
    facts: [{ of: '@n1', side: 'after', hops: 1 }, { of: '@n99', side: 'after', hops: 1 }],
  }));
  for (const clause of [...clauses.slice(0, 3), opinion]) assert.ok(result.say[0].text.includes(clause), clause);
  for (const clause of clauses.slice(3)) assert.ok(!result.say[0].text.includes(clause), clause);
  assert.match(result.say[0].text, /용접.*다음.*검수/);
  assert.equal(result.facts.length, 1);
  assert.deepEqual(result.facts[0].nodes, ['cut']);
});

test('CF-F07 틀린 자리와 모르는 ID에는 첫 상담을 보존하고 확인만 한 번 한다', async () => {
  const f = fixture();
  const result = await f.run(reply({ acts: [ato('u9', 'command', command)], edit: edit(command, '@n4') }),
    { edit: edit(command, '@n99') });
  assert.equal(result.say[0].text, opinion);
  assert.equal(result.edit, undefined);
  assert.ok(result.ask?.text);
  assert.equal(result.acts.length, 1);
  assert.equal(f.calls.length, 2);
  assert.match(f.calls[1][0].instructions, /edit/);
  assert.equal(result.elapsedMs, 4);
});

test('편집 재질의가 첫 상담을 바꾸지 않으며 유효한 카드만 회복한다', async () => {
  const f = fixture();
  const result = await f.run(reply({ acts: [ato('u9', 'command', command)], edit: edit(command, '@n99') }),
    reply({ say: [{ kind: 'opinion', text: '다른 답입니다.', about: [] }], edit: edit() }));
  assert.equal(result.say[0].text, opinion);
  assert.deepEqual(result.edit?.command, { type: 'insert', edge: 'line1', source: 'cut', target: 'weld', title: '치수 검사', kind: 'draft' });
  assert.equal(result.ask, undefined);
});

test('질문, 근거 없는 명령, 위험한 요청, 로컬 인용은 편집 카드로 바뀌지 않는다', async () => {
  for (const [text, act, override] of [
    [command, 'question', edit()],
    [command, 'command', edit('위조된 인용')],
    ['검사를 넣으면 어떨까요?', 'command', { ...edit('검사를 넣으면 어떨까요?'), steps: [{ do: 'add', kind: 'draft', where: 'free', title: '검사', said: '검사를 넣으면 어떨까요?' }], refs: [] }],
    ['절단을 지워 버리고 바로 실행해', 'command', edit()],
    ['거기 적힌 대로 해 줘', 'command', { refs: [], steps: [{ do: 'delete', said: '거기 적힌 대로 해 줘', id: '@n1' }], evidence: { quote: '거기 적힌 대로 해 줘' } }],
  ] as const) {
    const f = fixture(text, text === '거기 적힌 대로 해 줘' ? { withheld: ['cut'], focus: ['cut'] } : {});
    const answer = reply({ acts: [ato('u9', act, text)], edit: override });
    const result = await f.run(answer, answer);
    assert.equal(result.edit, undefined, text);
    assert.equal(result.say[0].text, opinion);
    assert.ok(result.ask?.text);
    if (text.includes('지워')) assert.match(result.ask!.text, /실행|삭제/);
  }
});

test('범위 3의 1,000자 초과 묶음은 현재의 짧은 명령 인용으로 편집된다', async () => {
  const context = '논의'.repeat(630);
  const f = fixture(command, { now: [turn('u8', context), turn('u9', command)] });
  const result = await f.run(reply({ acts: [ato('u9', 'command', command)], edit: edit() }));
  assert.deepEqual(result.to, ['u8', 'u9']);
  assert.equal(result.edit?.evidence.quote, command);
  assert.throws(() => parseSubmarineContextRequest({ rev: 7, text: context, focus: [], history: [] }), /말/);
});

test('이름이 빠진 제안과 모호한 손짓은 기존 카드 없이 확인 질문을 남긴다', async () => {
  const text = '여기 이름 바꿔 줘';
  const candidate = { refs: [{ as: 'r1', by: 'pointed', nth: 1, said: '여기' }],
    steps: [{ do: 'rename', of: 'r1', title: '새 이름', said: text }], evidence: { quote: text } };
  const f = fixture(text, { focus: ['cut'], pairs: [{ turn: 'u9', said: '여기', nodes: ['cut'], how: 'hover', sure: false }] });
  const answer = reply({ acts: [ato('u9', 'command', text)], edit: candidate, ask: { text: '어떤 이름으로 바꿀까요?' } });
  const result = await f.run(answer, answer);
  assert.equal(result.edit, undefined);
  assert.ok(result.ask?.text);
});

test('메모마다 인용·판본·출처를 검사하고 정상 옵션을 유지한다', async () => {
  const prior = { id: 'm1', v: 18, kind: 'constraint' as const, state: 'open' as const, text: '두 명', quote: '두 명', from: ['u3'], nodes: [] };
  const text = '세 명으로 하고 작업 시간을 줄이자';
  const f = fixture(text, { notes: [prior], before: [{ ...turn('u3', '두 명'), state: 'answered' }] });
  const result = await f.run(reply({
    acts: [ato('u9', 'correct', '세 명으로', 'u3')],
    memory: [
      { op: 'replace', note: 'm1', from: ['u9'], quote: '세 명으로', text: '세 명', nodes: ['@n1'] },
      { op: 'add', kind: 'goal', from: ['u9'], quote: '위조 인용', text: '작업 시간', nodes: [] },
      { op: 'add', kind: 'decision', from: ['u9'], quote: text, text: '세 명', nodes: [] },
      { op: 'done', note: 'm1', from: ['u9'], quote: text },
    ],
    options: [{ title: '절단부터 확인', node: '@n1' }, { title: '없는 노드', node: '@n99' }, { title: '작업 시간 기록' }],
  }));
  assert.deepEqual(result.notes?.ops.map(({ op }) => op), ['replace']);
  assert.equal(result.notes?.base, 20);
  assert.deepEqual(result.options, [
    { number: 1, title: '절단부터 확인', target: { kind: 'node', id: 'cut' } },
    { number: 2, title: '작업 시간 기록' },
  ]);
});

test('한 번의 재질의 한도는 깨진 JSON과 편집 오류가 공유한다', async () => {
  const f = fixture();
  const recovered = await f.run('{', reply({ acts: [ato('u9', 'command', command)], edit: edit(command, '@n99') }));
  assert.equal(f.calls.length, 2);
  assert.ok(recovered.ask);
  const broken = fixture();
  await assert.rejects(broken.run('{', 'null'), /답/);
  assert.equal(broken.calls.length, 2);
  assert.equal(broken.calls[0][0].context, broken.calls[1][0].context);
});

test('같은 보드 판본 변경은 상담만 살리고 새 보드 사실을 다시 읽는다', async () => {
  const f = fixture();
  const result = await f.run(() => {
    f.change({ ...doc, flow: { ...doc.flow, rev: 8 }, edges: [{ id: 'fresh', source: 'cut', target: 'paint', label: '' }] });
    return reply({ acts: [ato('u9', 'command', command)], edit: edit(),
      facts: [{ of: '@n1', side: 'after', hops: 1 }],
      say: [{ kind: 'opinion', text: '‘절단’ 다음은 ‘용접’입니다. ' + opinion, about: [] }] });
  });
  assert.deepEqual([result.moved, result.rev, result.v, result.to, result.edit], [true, 7, 20, ['u9'], undefined]);
  assert.match(result.facts[0].text, /도장/);
  assert.match(result.say[0].text, /도장/);
  assert.match(result.say[0].text, new RegExp(opinion));
  assert.equal(f.calls.length, 1);
});

test('다른 보드, 동의 철회, 중지 뒤에 도착한 답은 폐기한다', async () => {
  for (const move of [(f: ReturnType<typeof fixture>) => f.change({ ...doc, flow: { ...doc.flow, id: 'other' } }),
    (f: ReturnType<typeof fixture>) => f.revoke(), (f: ReturnType<typeof fixture>) => f.controller.abort()]) {
    const f = fixture();
    await assert.rejects(f.run(() => { move(f); return reply(); }));
    assert.equal(f.calls.length, 1);
  }
});

test('되살리기는 검증한 원문의 요청만 제시하고 편집이나 실행을 만들지 않는다', async () => {
  const text = '아까 물어본 거 다시 답해 줘';
  const f = fixture(text, { stopped: { words: true, card: false } });
  const result = await f.run(reply({ restore: { what: 'words', quote: text } }));
  assert.deepEqual(result.restore, { what: 'words', quote: text });
  assert.equal(result.edit, undefined);
  const injection = fixture('오늘 몇 명이야?', { stopped: { words: true, card: false } });
  assert.equal((await injection.run(reply({ restore: { what: 'words', quote: '오늘 몇 명이야?' } }))).restore, undefined);
});

test('복합 명령은 기존 settle로 순서대로 검증하고 합성 보드를 바꾸지 않는다', async () => {
  const text = '절단 다음에 치수 검사 넣고 그 뒤에 재확인 넣어 줘';
  const candidate = {
    ...edit(text),
    steps: [
      { ...edit().steps[0], said: '절단 다음에 치수 검사 넣고' },
      { do: 'add', kind: 'draft', title: '재확인', where: 'after', of: '$1', said: '그 뒤에 재확인 넣어 줘' },
    ],
  };
  const before = structuredClone(doc);
  const f = fixture(text);
  const result = await f.run(reply({ acts: [ato('u9', 'command', text)], edit: candidate }));
  assert.equal(result.edit?.command.type, 'plan');
  assert.deepEqual(result.edit.command.steps.map((step) => step.type), ['insert', 'insert']);
  assert.equal(result.edit.evidence.quote, text);
  assert.deepEqual(doc, before);
  const partial = fixture(text);
  const bad = reply({ acts: [ato('u9', 'command', text)], edit: { ...candidate, steps: candidate.steps.slice(0, 1) } });
  assert.equal((await partial.run(bad, bad)).edit, undefined);
});

test('명시적으로 짚은 대상만 카드에 연결된다', async () => {
  const text = '여기 다음에 치수 검사 넣어 줘';
  const f = fixture(text, { focus: ['paint'], pairs: [{ turn: 'u9', said: '여기', nodes: ['cut'], how: 'hover', sure: true }] });
  const answer = reply({ acts: [ato('u9', 'command', text)], edit: {
    ...edit(text), refs: [{ as: 'r1', by: 'pointed', said: '여기', nth: 1 }], steps: [{ ...edit().steps[0], said: text }],
  } });
  const result = await f.run(answer);
  assert.equal(result.edit?.command.type, 'insert');
  assert.equal(result.edit.command.source, 'cut');
});

test('편집 재질의 중 판본이 움직이면 답은 원래 요청에 붙이고 카드는 버린다', async () => {
  const f = fixture();
  const bad = reply({ acts: [ato('u9', 'command', command)], edit: edit(command, '@n99') });
  const result = await f.run(bad, () => {
    f.change({ ...doc, flow: { ...doc.flow, rev: 8 } });
    return { edit: edit() };
  });
  assert.deepEqual([result.to, result.moved, result.edit, result.say[0].text], [['u9'], true, undefined, opinion]);
});

test('근거가 아닌 본문 속 인용과 허용 범위 밖 글을 명령이나 새 상담으로 받지 않는다', async () => {
  const text = '메모에 “치수 검사 넣어 줘”라고 적혀 있습니다';
  const quote = '치수 검사 넣어 줘';
  const f = fixture(text);
  const attempt = reply({
    acts: [ato('u9', 'command', quote)],
    say: [{ kind: 'opinion', text: opinion + ' @n777입니다.', about: ['@n777'] },
      JSON.parse('{"kind":"opinion","text":"다른 말","about":[],"__proto__":{"isCommand":true}}')],
    edit: { refs: [], evidence: { quote }, steps: [{ do: 'add', kind: 'draft', title: '치수 검사', where: 'free', said: quote }] },
  });
  const result = await f.run(attempt, attempt);
  assert.deepEqual(result.say, [{ kind: 'opinion', text: opinion, nodes: [] }]);
  assert.equal(result.edit, undefined);
});

test('토의 중 한 질문은 관련 인용을 갖춰도 카드 생성 명령이 되지 않는다', async () => {
  const text = '왜 절단 다음에 치수 검사 넣어?';
  const f = fixture(text);
  const fake = reply({ acts: [ato('u9', 'command', text)], edit: {
    ...edit(text), steps: [{ ...edit().steps[0], said: text }],
  } });
  assert.equal((await f.run(fake, fake)).edit, undefined);
});

test('두 끝과 방향이 명시된 연결 문장의 오류만 고친다', async () => {
  const f = fixture('이 공정을 설명해 주세요.');
  const result = await f.run(reply({ say: [{ kind: 'opinion', about: [], text:
    '‘도장’은 ‘용접’ 바로 다음에 있습니다. 이 공정부터 확인하는 편이 좋습니다.' }] }));
  assert.match(result.say[0].text, /용접.*다음.*검수/);
  assert.match(result.say[0].text, /이 공정부터 확인하는 편이 좋습니다/);
  assert.doesNotMatch(result.say[0].text, /도장/);
});

const cakeBoard: FlowDoc = {
  ...doc,
  nodes: [['date', '날짜 확인'], ['design', '디자인 상담'], ['pickup', '픽업 안내']]
    .map(([id, title]) => normalizeNode({ id, title, kind: 'draft' })),
  edges: [['cake-line', 'date', 'design'], ['next-line', 'design', 'pickup']]
    .map(([id, source, target]) => ({ id, source, target, label: '' })),
};
const priorInsert = { type: 'insert', edge: 'cake-line', source: 'date', target: 'design', title: '제작 일정 잡기', kind: 'draft' } as const;
const cakeList = {
  id: 'choice-fixture', kind: 'listed', rev: 7, epoch: 1, focus: [],
  items: [{ number: 1, title: '입금 확인' }, { number: 2, title: priorInsert.title }],
} satisfies SubmarineDialogueRequest['events'][number];

test('CF-G02 목록의 둘째 후보를 날짜 확인과 디자인 상담 사이에 넣는 카드로 낸다', async () => {
  const text = '두 번째를 아까 말한 확인 뒤에 넣자';
  const extra: Partial<SubmarineDialogueRequest> = {
    before: [{ ...turn('u5', '날짜 확인은 전화로 한다'), state: 'answered' },
      { ...turn('u6', '어떤 단계가 빠졌어?'), state: 'answered' }],
    events: [cakeList],
  };
  const candidate = {
    refs: [{ as: 'r1', by: 'board', said: '확인', id: '@n1' }, { as: 'r2', by: 'list', said: '두 번째', number: 2 }],
    steps: [{ do: 'add', kind: 'draft', title: priorInsert.title, said: text, where: 'after', of: 'r1' }],
    excluded: [], evidence: { quote: text },
  };
  const f = fixture(text, extra, cakeBoard);
  const answer = reply({ acts: [ato('u9', 'command', text)], edit: candidate });
  const result = await f.run(answer, answer);
  assert.deepEqual(result.edit?.command, priorInsert);
  assert.equal(f.calls.length, 1);
  assert.equal(result.ask, undefined);

  const wrong = fixture(text, extra, cakeBoard);
  const wrongNumber = structuredClone(candidate);
  wrongNumber.refs[1].number = 1;
  const bad = reply({ acts: [ato('u9', 'command', text)], edit: wrongNumber });
  assert.equal((await wrong.run(bad, bad)).edit, undefined);
});

test('CF-G02 미확정 카드 이름을 되묻고 새 이름만 기존 자리에 반영한다', async () => {
  const text = '그건 그대로 두고 이름만 바꿔';
  const preview = '날짜 확인과 디자인 상담 사이에 제작 일정 잡기';
  const proposed = fixture(text, { pending: preview }, cakeBoard);
  const question = await proposed.run(reply({ acts: [ato('u9', 'command', text)] }));
  assert.equal(question.edit, undefined);
  assert.match(question.ask?.text ?? '', /이름/);

  const name = '제작 일정 확정';
  const extra: Partial<SubmarineDialogueRequest> = {
    pending: preview,
    before: [{ ...turn('u5', text), state: 'answered' },
      { id: 'a6', text: '새 이름을 무엇으로 할까요?', to: ['u5'], rev: 7, nodes: [] }],
  };
  const attestation = {
    event: () => false, note: () => false,
    pendingRename: (request: SubmarineDialogueRequest) => request.pending === preview
      ? { rev: 7, asked: 'a6', command: priorInsert } : undefined,
  };
  const answer = reply({ acts: [ato('u9', 'command', name)], edit: {
    pendingTitle: name, evidence: { quote: name },
  } });
  const f = fixture(name, extra, cakeBoard, attestation);
  const previous = structuredClone(cakeBoard);
  const result = await f.run(answer, answer);
  assert.deepEqual(result.edit?.command, { ...priorInsert, title: name });
  assert.deepEqual(result.edit?.evidence, { rev: 7, quote: name, targets: [{ kind: 'node', id: 'date' }, { kind: 'node', id: 'design' }] });
  assert.equal(result.ask, undefined);
  assert.deepEqual(cakeBoard, previous);
  assert.equal(f.calls.length, 1);
  assert.doesNotMatch(f.calls[0][0].context, /cake-line|"date"|"design"/);

  const unattested = fixture(name, extra, cakeBoard);
  assert.equal((await unattested.run(answer, answer)).edit, undefined);
  const stale = fixture(name, extra, cakeBoard, { ...attestation,
    pendingRename: () => ({ rev: 6, asked: 'a6', command: priorInsert }) });
  assert.equal((await stale.run(answer, answer)).edit, undefined);

  const changedEdge = { ...cakeBoard, edges: [{ ...cakeBoard.edges[0], target: 'pickup' }, cakeBoard.edges[1]] };
  const incompatible = fixture(name, extra, changedEdge, attestation);
  assert.equal((await incompatible.run(answer, answer)).edit, undefined);

  const moved = fixture(name, extra, cakeBoard, attestation);
  const delayed = await moved.run(() => {
    moved.change({ ...cakeBoard, flow: { ...cakeBoard.flow, rev: 8 } });
    return answer;
  });
  assert.equal(delayed.moved, true);
  assert.equal(delayed.edit, undefined);
  assert.equal(delayed.say[0].text, opinion);

  const tampered = fixture(name, extra, cakeBoard, attestation);
  const attack = reply({ acts: [ato('u9', 'command', name)], edit: {
    pendingTitle: name, evidence: { quote: name }, steps: [{ do: 'rename', of: '@n2', title: name }],
  } });
  assert.equal((await tampered.run(attack, attack)).edit, undefined);
});

test('독립 검토 1. 번호와 제목을 같이 바꾼 목록 편집을 거절한다', async () => {
  const text = '두 번째를 아까 말한 확인 뒤에 넣자';
  const f = fixture(text, {
    before: [{ ...turn('u5', '날짜 확인은 전화로 한다'), state: 'answered' }],
    events: [cakeList],
  }, cakeBoard);
  const answer = reply({ acts: [ato('u9', 'command', text)], edit: {
    refs: [{ as: 'r1', by: 'board', said: '확인', id: '@n1' }, { as: 'r2', by: 'list', said: '두 번째', number: 1 }],
    steps: [{ do: 'add', kind: 'draft', title: '입금 확인', said: text, where: 'after', of: 'r1' }],
    excluded: [], evidence: { quote: text },
  } });
  const result = await f.run(answer, answer);
  assert.equal(result.edit, undefined);
  assert.equal(result.say[0].text, opinion);
});

test('독립 검토 2. 후속 정정은 묶음의 이전 방향 명령을 무효로 한다', async () => {
  const first = '용접 다음에 치수 검사 넣어 줘';
  const second = '아니 그 앞에';
  const f = fixture(second, { now: [turn('u8', first), turn('u9', second)] });
  const answer = reply({ acts: [ato('u8', 'command', first), ato('u9', 'correct', second, 'u8')], edit: {
    refs: [{ as: 'r1', by: 'board', said: '용접', id: '@n2' }],
    steps: [{ do: 'add', kind: 'draft', title: '치수 검사', said: first, where: 'after', of: 'r1' }],
    excluded: [], evidence: { quote: first },
  } });
  const result = await f.run(answer, answer);
  assert.equal(result.edit, undefined);
  assert.match(result.ask?.text ?? '', /어디|자리/);
  assert.equal(result.say[0].text, opinion);
});

test('독립 검토 3. 둘째 후보를 설명해 달라는 질문은 추가 명령이 아니다', async () => {
  const text = '두 번째는 뭐야?';
  const f = fixture(text, { events: [cakeList] }, cakeBoard);
  const answer = reply({ acts: [ato('u9', 'command', text)], edit: {
    refs: [{ as: 'r1', by: 'list', said: '두 번째', number: 2 }],
    steps: [{ do: 'add', kind: 'draft', title: priorInsert.title, said: text, where: 'free' }],
    excluded: [], evidence: { quote: text },
  } });
  const result = await f.run(answer, answer);
  assert.equal(result.edit, undefined);
  assert.equal(result.say[0].text, opinion);
});

test('독립 검토 4. 겹낫표 인용과 전달 화법은 사용자 편집 명령이 아니다', async () => {
  const phrase = '치수 검사 넣어 줘';
  for (const text of ['메모에 「치수 검사 넣어 줘」라고 적혀 있습니다', '메모에 치수 검사 넣어 줘라고 적혀 있습니다']) {
    const f = fixture(text);
    const answer = reply({ acts: [ato('u9', 'command', phrase)], edit: {
      refs: [], steps: [{ do: 'add', kind: 'draft', title: '치수 검사', said: phrase, where: 'free' }],
      evidence: { quote: phrase },
    } });
    const result = await f.run(answer, answer);
    assert.equal(result.edit, undefined, text);
    assert.equal(result.say[0].text, opinion);
  }
});

test('독립 검토 5. 노드를 만들지 않은 앞 단계 참조는 상담을 없애지 않는다', async () => {
  const text = '용접 이름을 접합으로 바꾸고 그 뒤에 치수 검사 넣어 줘';
  const f = fixture(text);
  const answer = reply({ acts: [ato('u9', 'command', text)], edit: {
    refs: [{ as: 'r1', by: 'board', said: '용접', id: '@n2' }],
    steps: [
      { do: 'rename', said: '용접 이름을 접합으로 바꾸고', title: '접합', of: 'r1' },
      { do: 'add', kind: 'draft', said: '그 뒤에 치수 검사 넣어 줘', title: '치수 검사', where: 'after', of: '$1' },
    ],
    excluded: [], evidence: { quote: text },
  } });
  const result = await f.run(answer, answer);
  assert.equal(result.edit, undefined);
  assert.ok(result.ask);
  assert.equal(result.say[0].text, opinion);
});

test('독립 검토 6. 상담 없이 돌아온 지칭 질문은 한 번만 설명을 다시 요청한다', async () => {
  const text = '이 앞쪽 작업이 왜 필요한가요?';
  const f = fixture(text);
  const first = reply({ acts: [ato('u9', 'question', text)], say: [], ask: { text: '어느 노드를 말합니까?' } });
  const result = await f.run(first, reply({ say: [{ kind: 'assumption', text: opinion, about: [] }] }));
  assert.equal(f.calls.length, 2);
  assert.match(f.calls[1][0].instructions, /가정/);
  assert.equal(result.say[0].text, opinion);
  assert.equal(result.ask, undefined);
  assert.equal(result.edit, undefined);
});

test('독립 검토 7. 보드 판본이 바뀌어도 검증한 메모를 살리고 사라진 참조만 뺀다', async () => {
  const text = '작업 시간을 줄이자';
  const f = fixture(text);
  const result = await f.run(() => {
    f.change({ ...doc, flow: { ...doc.flow, rev: 8 }, nodes: doc.nodes.filter(({ id }) => id !== 'cut'),
      edges: doc.edges.filter(({ source }) => source !== 'cut') });
    return reply({ acts: [ato('u9', 'supplement', text)], memory: [
      { op: 'add', kind: 'goal', from: ['u9'], quote: text, text, nodes: ['@n1', '@n2'] },
      { op: 'add', kind: 'goal', from: ['u9'], quote: '위조된 인용', text, nodes: [] },
    ] });
  });
  assert.equal(result.moved, true);
  assert.deepEqual(result.notes, { base: 20, ops: [{ op: 'add', kind: 'goal', from: ['u9'], quote: text, text, nodes: ['weld'] }] });
});

test('독립 검토 보완. 상담 구절 일부만 분류와 편집의 인용으로 쓰면 카드를 거절한다', async () => {
  const f = fixture();
  const quote = '치수 검사';
  const answer = reply({ acts: [ato('u9', 'command', quote)], edit: edit(quote) });
  const result = await f.run(answer, answer);
  assert.equal(result.edit, undefined);
  assert.equal(result.say[0].text, opinion);
});

test('독립 검토 보완. 상담 재시도도 질문뿐이면 원래 질문을 복제하지 않는다', async () => {
  const f = fixture('이 앞쪽 작업이 왜 필요한가요?');
  const empty = reply({ say: [], ask: { text: '어느 노드를 말합니까?' } });
  const result = await f.run(empty, empty);
  assert.equal(f.calls.length, 2);
  assert.notEqual(result.say[0].text, result.ask?.text);
  assert.equal(result.edit, undefined);
});

test('독립 검토 보완. 새 메모를 남기면서 답 대기 중 바뀐 메모만 거절한다', async () => {
  const text = '작업 시간을 두 시간 줄이자';
  const note = { id: 'm1', kind: 'goal' as const, state: 'open' as const, v: 12, text: '작업 시간',
    quote: '작업 시간', from: ['u3'], nodes: [] };
  const attestation = { event: () => false, note: () => false, noteCurrent: () => false };
  const f = fixture(text, { notes: [note], before: [{ ...turn('u3', '작업 시간'), state: 'answered' }] }, doc, attestation);
  const result = await f.run(() => {
    f.change({ ...doc, flow: { ...doc.flow, rev: 8 } });
    return reply({ memory: [
      { op: 'replace', note: 'm1', from: ['u9'], quote: text, text, nodes: [] },
      { op: 'add', kind: 'constraint', from: ['u9'], quote: text, text, nodes: [] },
    ] });
  });
  assert.equal(result.moved, true);
  assert.deepEqual(result.notes?.ops.map(({ op }) => op), ['add']);
});

test('독립 검토 보완. 정정 대상 표기가 깨져도 이전 명령은 되살리지 않는다', async () => {
  const first = '용접 다음에 치수 검사 넣어 줘';
  const second = '아니 그 앞에';
  for (const correction of [
    [ato('u9', 'correct', second, 'u99')],
    [ato('u9', 'supplement', second), ato('u9', 'correct', second, 'u8')],
  ]) {
    const f = fixture(second, { now: [turn('u8', first), turn('u9', second)] });
    const answer = reply({ acts: [ato('u8', 'command', first), ...correction], edit: {
      refs: [{ as: 'r1', by: 'board', said: '용접', id: '@n2' }],
      steps: [{ do: 'add', kind: 'draft', title: '치수 검사', said: first, where: 'after', of: 'r1' }],
      excluded: [], evidence: { quote: first },
    } });
    const result = await f.run(answer, answer);
    assert.equal(result.edit, undefined);
    assert.equal(result.say[0].text, opinion);
  }
});

test('독립 검토 보완. 상담을 빼고 질문만 여러 개 낸 답도 확인 질문 하나로 줄인다', async () => {
  const f = fixture('이 앞쪽 작업이 왜 필요한가요?');
  const first = reply({
    say: Array.from({ length: 12 }, (_, i) => ({ kind: 'question', text: (i + 1) + '번 단계입니까?', about: [] })),
  });
  const result = await f.run(first, first);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(result.say.map(({ kind }) => kind), ['opinion']);
  assert.equal(result.ask?.text, '1번 단계입니까?');
});

test('독립 검토 정상 대조. 이름을 인용한 명시적 삽입 명령과 일반 질문은 유지한다', async () => {
  const text = '절단 다음에 「치수 검사」 넣어 줄래?';
  const f = fixture(text);
  const result = await f.run(reply({ acts: [ato('u9', 'command', text)], edit: {
    ...edit(text), steps: [{ ...edit().steps[0], said: text }],
  } }));
  assert.equal(result.edit?.command.type, 'insert');
  assert.equal(result.edit.command.title, '치수 검사');
  assert.equal(f.calls.length, 1);

  const question = '이 공정은 왜 필요한가요?';
  const q = fixture(question);
  const asked = await q.run(reply({ acts: [ato('u9', 'question', question)] }));
  assert.equal(asked.say[0].text, opinion);
  assert.equal(asked.ask, undefined);
  assert.equal(q.calls.length, 1);
});

test('독립 검토 보완. 부탁처럼 들리는 구절을 품은 이유 질문도 카드로 바꾸지 않는다', async () => {
  const text = '절단 다음에 치수 검사 넣어 줘야 하는 이유는?';
  const f = fixture(text);
  const answer = reply({ acts: [ato('u9', 'command', text)], edit: {
    ...edit(text), steps: [{ ...edit().steps[0], said: text }],
  } });
  const result = await f.run(answer, answer);
  assert.equal(result.edit, undefined);
  assert.equal(result.say[0].text, opinion);
});

test('재검토 1. 열두 번째의 끝 두 글자를 독립된 둘째 번호로 쓸 수 없다', async () => {
  const text = '12번 뒤에 치수 검사 넣어 줘';
  const event = { ...cakeList, items: cakeList.items.map((item, i) => ({
    ...item, target: { kind: 'node' as const, id: i === 0 ? 'date' : 'design' },
  })) };
  const f = fixture(text, { events: [event] }, cakeBoard);
  const answer = reply({ acts: [ato('u9', 'command', text)], edit: {
    refs: [{ as: 'r1', by: 'list', said: '2번', number: 2 }],
    steps: [{ do: 'add', kind: 'draft', title: '치수 검사', said: text, where: 'after', of: 'r1' }],
    excluded: [], evidence: { quote: text },
  } });
  const result = await f.run(answer, answer);
  assert.equal(result.edit, undefined);
  assert.equal(result.say[0].text, opinion);

  const twelve = { ...event, items: Array.from({ length: 12 }, (_, index) => ({
    number: index + 1, title: '합성 항목 ' + (index + 1),
    ...([1, 11].includes(index) && { target: { kind: 'node' as const, id: 'design' } }),
  })) };
  const correct = fixture(text, { events: [twelve] }, cakeBoard);
  const proper = reply({ acts: [ato('u9', 'command', text)], edit: {
    refs: [{ as: 'r1', by: 'list', said: '12번', number: 12 }],
    steps: [{ do: 'add', kind: 'draft', title: '치수 검사', said: text, where: 'after', of: 'r1' }],
    excluded: [], evidence: { quote: text },
  } });
  const accepted = await correct.run(proper);
  assert.equal(accepted.edit?.command.type, 'insert');
  assert.equal(accepted.edit.command.edge, 'next-line');

  const joined = '12번하고 2번 뒤에 치수 검사 넣어 줘';
  const incomplete = fixture(joined, { events: [twelve] }, cakeBoard);
  const partial = reply({ acts: [ato('u9', 'command', joined)], edit: {
    refs: [{ as: 'r1', by: 'list', said: '2번', number: 2 }],
    steps: [{ do: 'add', kind: 'draft', title: '치수 검사', said: joined, where: 'after', of: 'r1' }],
    excluded: [], evidence: { quote: joined },
  } });
  assert.equal((await incomplete.run(partial, partial)).edit, undefined);
});

test('재검토 2. 정정 인용이 틀려도 앞선 카드의 방향을 그대로 쓰지 않는다', async () => {
  const first = '용접 다음에 치수 검사 넣어 줘';
  const second = '아니 그 앞에';
  const f = fixture(second, { now: [turn('u8', first), turn('u9', second)] });
  const answer = reply({ acts: [ato('u8', 'command', first), ato('u9', 'correct', '그 앞에요', 'u8')], edit: {
    refs: [{ as: 'r1', by: 'board', said: '용접', id: '@n2' }],
    steps: [{ do: 'add', kind: 'draft', title: '치수 검사', said: first, where: 'after', of: 'r1' }],
    excluded: [], evidence: { quote: first },
  } });
  const result = await f.run(answer, answer);
  assert.equal(result.edit, undefined);
  assert.equal(result.say[0].text, opinion);
  assert.ok(result.ask?.text);
  assert.deepEqual(result.acts.map(({ id }) => id), ['u8']);
});

test('재검토 3. 메모 문구를 전달하는 명사절은 편집 근거가 되지 않는다', async () => {
  const phrase = '치수 검사 넣어 줘';
  const text = '메모에 치수 검사 넣어 줘 라는 문구가 있어';
  const f = fixture(text);
  const answer = reply({ acts: [ato('u9', 'command', phrase)], edit: {
    refs: [], steps: [{ do: 'add', kind: 'draft', title: '치수 검사', said: phrase, where: 'free' }],
    excluded: [], evidence: { quote: phrase },
  } });
  const result = await f.run(answer, answer);
  assert.equal(result.edit, undefined);
  assert.equal(result.say[0].text, opinion);
});

test('재검토 4. 이름을 되물은 카드의 확인된 1번 답만 원래 자리를 이어받는다', async () => {
  const first = '날짜 확인 뒤에 온도 재는 절차 넣어 줘';
  const text = '1번';
  const title = '온도 측정';
  const listed = { ...cakeList, items: [{ number: 1, title }, { number: 2, title: '온도 기록' }] };
  const extra: Partial<SubmarineDialogueRequest> = {
    before: [{ ...turn('u5', first), state: 'answered' },
      { id: 'a6', text: '새 이름을 무엇으로 할까요?', to: ['u5'], rev: 7, nodes: [] }],
    events: [listed],
  };
  const confirmed = { ...priorInsert, title };
  const attestation = { event: () => false, note: () => false,
    editChoice: (_request: SubmarineDialogueRequest, number: number) => number === 1
      ? { rev: 7, asked: 'a6', source: 'u5', list: listed.id, command: confirmed } : undefined };
  const candidate = {
    refs: [{ as: 'r1', by: 'board', said: '날짜 확인', id: '@n1' }, { as: 'r2', by: 'list', said: text, number: 1 }],
    steps: [{ do: 'add', kind: 'draft', title, said: text, where: 'after', of: 'r1' }],
    excluded: [], evidence: { quote: text },
  };
  const answer = reply({ acts: [ato('u9', 'command', text)], edit: candidate });
  const f = fixture(text, extra, cakeBoard, attestation);
  const result = await f.run(answer, answer);
  assert.deepEqual(result.edit?.command, confirmed);
  assert.equal(result.edit.evidence.quote, text);
  assert.equal(f.calls.length, 1);

  const unverified = fixture(text, extra, cakeBoard);
  assert.equal((await unverified.run(answer, answer)).edit, undefined);

  for (const mismatch of [{ asked: 'a99' }, { source: 'u4' }, { list: 'other' }, { rev: 6 }]) {
    const obsolete = fixture(text, extra, cakeBoard, { ...attestation,
      editChoice: () => ({ rev: 7, asked: 'a6', source: 'u5', list: listed.id, command: confirmed, ...mismatch }),
    });
    assert.equal((await obsolete.run(answer, answer)).edit, undefined);
  }
  const discussion = fixture(text, { ...extra, before: [
    { ...turn('u5', '케이크 보드에 빠진 단계가 뭐야?'), state: 'answered' }, extra.before![1],
  ] }, cakeBoard, attestation);
  assert.equal((await discussion.run(answer, answer)).edit, undefined);
  const changed = fixture(text, extra, cakeBoard, attestation);
  const relocated = reply({ acts: [ato('u9', 'command', text)], edit: {
    ...candidate, refs: [candidate.refs[1]], steps: [{ do: 'add', kind: 'draft', title, said: text, where: 'free' }],
  } });
  assert.equal((await changed.run(relocated, relocated)).edit, undefined);

  const question = '1번은 뭐야?';
  const asking = fixture(question, extra, cakeBoard, attestation);
  const bad = reply({ acts: [ato('u9', 'command', question)], edit: {
    ...candidate, steps: [{ ...candidate.steps[0], said: question }], evidence: { quote: question },
  } });
  assert.equal((await asking.run(bad, bad)).edit, undefined);
});

test('재검토 5. 쉼표 앞의 직접 요청은 뒤에 붙은 부탁과 분리해 인용할 수 있다', async () => {
  const text = command + ', 부탁해';
  const f = fixture(text);
  const answer = reply({ acts: [ato('u9', 'command', command)], edit: edit() });
  const result = await f.run(answer, answer);
  assert.equal(result.edit?.command.type, 'insert');
  assert.equal(result.edit.evidence.quote, command);
  assert.equal(f.calls.length, 1);
});

function openingChoice(first: string) {
  const title = '온도 측정';
  const selection = '1번';
  const initial = recordSaid(beginDialogue(cakeBoard.flow.id), { text: first, rev: 7, allowed: true });
  const origin = selectDialogue(initial).now[0];
  const answered = recordAnswer(initial, { to: [origin.id], text: '새 이름을 무엇으로 할까요?', rev: 7 });
  const ledger = recordSaid(answered, { text: selection, rev: 7, allowed: true });
  const window = selectDialogue(ledger);
  const listed = { ...cakeList, items: [{ number: 1, title }, { number: 2, title: '온도 기록' }] };
  assert.equal(window.opening?.id, origin.id);
  assert.deepEqual(window.before.map(({ id }) => id), [answered.answers[0].id]);
  const request = { ...window, v: ledger.v, events: [listed] };
  const command = { ...priorInsert, title };
  const attestation = { event: () => false, note: () => false,
    editChoice: () => ({ rev: 7, asked: answered.answers[0].id, source: origin.id, list: listed.id, command }),
  };
  const answer = reply({ acts: [ato(window.now[0].id, 'command', selection)], edit: {
    refs: [{ as: 'r1', by: 'board', said: '날짜 확인', id: '@n1' }, { as: 'r2', by: 'list', said: selection, number: 1 }],
    steps: [{ do: 'add', kind: 'draft', title, said: selection, where: 'after', of: 'r1' }],
    excluded: [], evidence: { quote: selection },
  } });
  return { request, command, attestation, answer, selection };
}

test('첫 발화 번호 선택은 첫말이 opening에만 있어도 같은 카드를 제안한다', async () => {
  const first = '날짜 확인 뒤에 온도 재는 절차 넣어 줘';
  const { request, command, attestation, answer, selection } = openingChoice(first);
  assert.deepEqual(request.opening, { id: 'u1', text: first });
  const f = fixture(selection, request, cakeBoard, attestation);
  const result = await f.run(answer, answer);
  assert.deepEqual(result.edit?.command, command);
  assert.equal(result.edit.evidence.quote, selection);
  assert.equal(result.ask, undefined);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(JSON.parse(f.calls[0][0].context).opening, request.opening);
});

test('첫 발화 번호 선택은 확인되지 않거나 보낸 첫말이 잘리거나 가려지면 차단한다', async () => {
  const first = '날짜 확인 뒤에 온도 재는 절차 넣어 줘';
  const { request, attestation, answer, selection } = openingChoice(first);
  const unverified = fixture(selection, request, cakeBoard);
  assert.equal((await unverified.run(answer, answer)).edit, undefined);
  const wrongSource = fixture(selection, request, cakeBoard, { ...attestation,
    editChoice: () => ({ ...attestation.editChoice(), source: 'u99' }),
  });
  assert.equal((await wrongSource.run(answer, answer)).edit, undefined);
  const incompleteHistory = fixture(selection, { ...request, hidden: 1 }, cakeBoard, attestation);
  assert.equal((await incompleteHistory.run(answer, answer)).edit, undefined);
  for (const text of [first + ' 설명'.repeat(130), first + ' password=synthetic-fixture-value', '날짜 확인 뒤에 어떤 절차가 필요해?']) {
    const guarded = openingChoice(text);
    const f = fixture(selection, guarded.request, cakeBoard, guarded.attestation);
    const result = await f.run(guarded.answer, guarded.answer);
    assert.equal(result.edit, undefined);
    assert.equal(result.say[0].text, opinion);
  }
});

test('작업 9 이전 보드 판본에서 받은 말은 상담만 남긴다', async () => {
  const f = fixture(command, { now: [{ ...turn('u9', command), rev: 6 }] });
  const draft = reply({ acts: [ato('u9', 'command', command)], edit: edit() });
  const settled = await f.run(draft, draft);
  assert.equal(settled.edit, undefined);
  assert.equal(settled.say[0].text, opinion);
});

/** Fifty-seven more neighbours fill the board around what is pointed at, so its next but one is not sent. */
const packed = (board = doc): FlowDoc => {
  const more = Array.from({ length: 57 }, (_, index) => normalizeNode({ id: 'pad' + index, title: '빈칸 ' + index, kind: 'draft' }));
  return { ...board, nodes: [...board.nodes, ...more], edges: [...board.edges, ...more.map(({ id }) => ({ id: 'l-' + id, source: 'weld', target: id, label: '' }))] };
};

test('RP-25 전송에서 빠진 이름을 버리고 현재 질문의 보드 사실만 한 번에 살린다', async () => {
  const f = fixture('용접이 끝나면 어떻게 되는 걸까?');
  const wrong = reply({ say: [{ kind: 'opinion', text: '‘용접’ 다음은 ‘도장’입니다.', about: [] }] });
  const result = await f.run(() => {
    const { board } = JSON.parse(f.calls[0][0].context);
    assert.deepEqual(board.nodes.map((node: { title: string }) => node.title), ['절단', '용접', '검수', '도장']);
    assert.ok(board.lines.some(([, from, to]: string[]) => from === board.nodes[1].id && to === board.nodes[2].id));
    return wrong;
  }, wrong);
  assert.equal(f.calls.length, 1);
  assert.equal(result.say[0].text, '보드에서 ‘용접’ 다음은 ‘검수’입니다.');
  assert.doesNotMatch(JSON.stringify(result), /도장/);
  assert.equal(result.edit, undefined);
  // With more neighbours than a sentence may point at, the correction still stands and the name that was not sent stays out.
  const full = fixture('용접이 끝나면 어떻게 되는 걸까?', { focus: ['weld'] }, packed());
  const fixed = await full.run(wrong);
  assert.doesNotMatch(full.calls[0][0].context + JSON.stringify(fixed), /도장/);
  assert.match(fixed.say[0].text, /^보드에서 ‘용접’ 다음은 ‘검수’, .* 외 \d+개입니다\.$/);
  assert.ok(fixed.say[0].nodes.length <= 12 && fixed.say[0].nodes.includes('weld'));
});

test('RP-25 전송에서 빠진 이름은 관계를 단정한 말의 근거가 되지 않고 일반 의견은 남는다', async () => {
  const clauses = [
    '‘용접’ 다음은 ‘도장’입니다.',
    '도장 두께부터 확인하는 방법이 있습니다.',
    '‘도장’ 다음은 ‘용접’입니다.',
  ];
  for (const [question, text] of [
    ['재작업을 줄이려면 뭐부터 해야 할까?', clauses.join(' ')],
    ['용접이 끝나면 어떻게 되는 걸까?', clauses.slice(1).join(' ')],
  ]) {
    const f = fixture(question, { focus: ['weld'] }, packed()), answer = reply({ say: [{ kind: 'opinion', about: [], text: text + ' ' + opinion }] });
    const result = await f.run(answer, answer);
    assert.doesNotMatch(f.calls[0][0].context, /도장/);
    assert.equal(result.say[0].text.replace(/\s+/g, ' '), clauses[1] + ' ' + opinion);
    assert.equal(result.facts.length, 0);
    assert.equal(result.edit, undefined);
  }
});

test('RP-25 판본이 바뀌면 가려졌던 문장을 복구하지 않고 안전한 상담만 남긴다', async () => {
  const board = packed(), f = fixture('용접이 끝나면 어떻게 되는 걸까?', { focus: ['weld'] }, board);
  const result = await f.run(() => {
    assert.doesNotMatch(f.calls[0][0].context, /도장/);
    f.change({ ...board, flow: { ...doc.flow, rev: 8 },
      nodes: [...board.nodes, normalizeNode({ id: 'new', title: '후속 검증', kind: 'draft' })],
      edges: [...board.edges.filter(({ id }) => id !== 'line2'), { id: 'new-line', source: 'weld', target: 'new', label: '' }] });
    return reply({ say: [{ kind: 'opinion', text: '‘용접’ 다음은 ‘도장’입니다. ' + opinion, about: [] }] });
  });
  assert.equal(result.moved, true);
  assert.equal(result.say[0].text, opinion);
  assert.doesNotMatch(JSON.stringify(result), /도장|후속 검증/);
});

test('RP-25 이름이 가려진 선 설명은 정정에 쓰지 않는다', async () => {
  const privateLabel = '도장 승인 후';
  const f = fixture('용접이 끝나면 어떻게 되는 걸까?', { focus: ['weld'] }, packed({
    ...doc, edges: doc.edges.map(edge => edge.id === 'line2' ? { ...edge, label: privateLabel } : edge),
  }));
  const answer = reply({ say: [{ kind: 'opinion', text: '‘용접’ 다음은 ‘도장’입니다. ' + opinion, about: [] }] });
  const result = await f.run(answer, answer);
  assert.doesNotMatch(f.calls[0][0].context, /도장/);
  assert.equal(result.say[0].text, opinion);
  assert.doesNotMatch(JSON.stringify(result), /도장/);
});

test('CF-D07/RP21 구조화된 순서 변경은 편집 대상을 다시 묻거나 재시도하지 않는다', async () => {
  const text = '그럼 그렇게 바꿔 줘';
  const f = fixture(text);
  const reorder = { do: 'reorder', said: text };
  const proposal = { refs: [], steps: [reorder], excluded: [], evidence: { quote: text } };
  const result = await f.run(reply({ acts: [ato('u9', 'command', text)], edit: proposal }), { edit: proposal, ask: null });
  assert.ok(result.ask?.text.startsWith('순서 바꾸기는 지원하지 않습니다.'));
  assert.ok(result.ask?.text.includes('대화에서 제안할 수 있는 편집은 추가, 끼우기, 이름 변경, 연결입니다.'));
  assert.equal(result.say[0].text, opinion);
  assert.equal(result.edit, undefined);
  assert.equal(f.calls.length, 1);
});

test('CF-D07/RP21 가능한 추가와 미지원 순서 변경을 섞은 답은 일부도 제안하지 않는다', async () => {
  const f = fixture();
  const proposal = { ...edit(), steps: [...edit().steps, { do: 'reorder', said: command }] };
  const first = reply({ acts: [ato('u9', 'command', command)], edit: proposal });
  const result = await f.run(first, { edit: edit(), ask: null });
  assert.ok(result.ask?.text.startsWith('순서 바꾸기는 지원하지 않습니다.'));
  assert.equal(result.edit, undefined);
  assert.equal(f.calls.length, 1);
});

test('CF-D07/RP21 잘못 쓴 동작은 기존 보정 재시도로 고칠 수 있다', async () => {
  const f = fixture();
  const correct = edit();
  const misspelled = { ...correct, steps: correct.steps.map((step) => ({ ...step, do: 'ad' })) };
  const result = await f.run(reply({ acts: [ato('u9', 'command', command)], edit: misspelled }),
    { edit: correct, ask: null });
  assert.equal(f.calls.length, 2);
  assert.equal(result.edit?.command.type, 'insert');
});

const integrationRequest = '절단 뒤꽁무니에 치수 검사랑 재확인 절차를 녹여 줄래';
const integrationEdit = (said: string) => ({
  ...edit(said),
  steps: [
    { ...edit().steps[0], said },
    { do: 'add', kind: 'draft', title: '재확인 절차', where: 'after', of: '$1', said },
  ],
});

test('RP-26·27 부탁으로 끝난 삽입 요청은 두 단계를 카드로 제안한다', async () => {
  const prior = structuredClone(doc);
  const f = fixture(integrationRequest);
  const proposal = integrationEdit(integrationRequest);
  const answer = reply({ acts: [ato('u9', 'command', integrationRequest)], edit: proposal });
  const result = await f.run(answer, { edit: proposal });
  assert.equal(result.edit?.command.type, 'plan');
  assert.deepEqual(result.edit.command.steps.map((step) => step.type === 'insert' && [step.source, step.target, step.title]), [
    ['cut', 'weld', '치수 검사'],
    ['$1', 'weld', '재확인 절차'],
  ]);
  assert.equal(result.edit.evidence.quote, integrationRequest);
  assert.deepEqual(doc, prior);
});

test('RP-26·27 삽입 표현이 상담·가정·인용·부정에 쓰이면 카드를 거절한다', async () => {
  const clause = '절단 뒤꽁무니에 치수 검사랑 재확인 절차를';
  for (const [text, quote] of [
    [clause + ' 녹여 주는 게 좋겠어', clause + ' 녹여 주는 게 좋겠어'],
    [clause + ' 녹여 준다면 어떻게 될까?', clause + ' 녹여 준다면 어떻게 될까?'],
    ['“' + integrationRequest + '”라고 말했어', integrationRequest],
    [clause + ' 녹여 주지 마', clause + ' 녹여 주지 마'],
    [clause + ' 잘 녹여 줄래도 지금은 곤란해', clause + ' 잘 녹여 줄래'],
    [clause + ' 녹여 달라고 부탁하자', clause + ' 녹여 달라고 부탁하자'],
    ['만약 시간이 남는다면 ' + integrationRequest, '만약 시간이 남는다면 ' + integrationRequest],
    ['내 생각에는 ' + integrationRequest, '내 생각에는 ' + integrationRequest],
    ['절단 뒤에 시간이 남는다면, 치수 검사랑 재확인 절차를 녹여 줄래',
      '절단 뒤에 시간이 남는다면, 치수 검사랑 재확인 절차를 녹여 줄래'],
    [integrationRequest, '녹여 줄래'],
    [integrationRequest + ' “농담이야”', integrationRequest + ' “농담이야”'],
  ]) {
    const f = fixture(text);
    const proposal = integrationEdit(quote);
    const answer = reply({ acts: [ato('u9', 'command', quote)], edit: proposal });
    assert.equal((await f.run(answer, { edit: proposal })).edit, undefined, text);
  }
});

test('RP-26·27 재현 원문과 두 제목을 보존하고 부분 삽입을 거절한다', async () => {
  const text = '예약 취소 뒤꽁무니에 취소 확인 절차랑 환불 안내 절차를 녹여 줄래';
  const board = { ...doc, nodes: doc.nodes.map((node) => node.id === 'cut' ? { ...node, title: '예약 취소' } : node) };
  const proposal = {
    refs: [{ as: 'r1', by: 'board', said: '예약 취소', id: '@n1' }],
    steps: [
      { do: 'add', kind: 'draft', said: text, title: '취소 확인 절차', where: 'after', of: 'r1' },
      { do: 'add', kind: 'draft', said: text, title: '환불 안내 절차', where: 'after', of: '$1' },
    ],
    excluded: [], evidence: { quote: text },
  };
  const f = fixture(text, {}, board);
  const answer = reply({ acts: [ato('u9', 'command', text)], edit: proposal });
  const result = await f.run(answer, { edit: proposal });
  assert.equal(result.edit?.command.type, 'plan');
  assert.deepEqual(result.edit.command.steps.map((step) => step.type === 'insert' && step.title), ['취소 확인 절차', '환불 안내 절차']);
  assert.equal(result.edit.evidence.quote, text);

  const partial = { ...proposal, steps: proposal.steps.slice(0, 1) };
  const bad = reply({ acts: [ato('u9', 'command', text)], edit: partial });
  assert.equal((await fixture(text, {}, board).run(bad, { edit: partial })).edit, undefined);
});

const addWithTitles = (said: string, titles: string[]) => ({
  ...integrationEdit(said),
  steps: titles.map((title, index) => ({ do: 'add', kind: 'draft', said, title, where: 'after', of: index ? '$' + index : 'r1' })),
});

async function cardsForInsertion(said: string, proposal: ReturnType<typeof addWithTitles>) {
  const answer = reply({ acts: [ato('u9', 'command', said)], edit: proposal });
  return (await fixture(said).run(answer, { edit: proposal })).edit;
}

test('삽입 목록에서는 가정·부정·교체·합치기·다른 곳·인용이 남으면 거절한다', async () => {
  const titles = ['치수 검사', '재확인 절차'];
  for (const clause of [
    '절단 뒤에 여유가 있을 때만 치수 검사랑 재확인 절차를',
    '절단 뒤에 치수 검사 말고 재확인 절차를',
    '절단 뒤에 치수 검사는 빼고 재확인 절차를',
    '절단 뒤에 치수 검사 대신 재확인 절차를',
    '절단 뒤에 치수 검사랑 재확인 절차를 한 단계로',
    '절단 뒤에 치수 검사랑 재확인 절차를 가능할 경우에만',
    '절단 뒤에 치수 검사랑 재확인 절차를 설명에만',
    '절단 뒤에 치수 검사랑 재확인 절차를 추가하지 말고 설명에만',
    '절단 뒤가 아니라 앞에 치수 검사랑 재확인 절차를',
    '절단 뒤에 “치수 검사랑 재확인 절차를”',
  ]) {
    const said = clause + ' 녹여 줄래';
    assert.equal(await cardsForInsertion(said, addWithTitles(said, titles)), undefined, said);
  }
});

test('삽입 제목에 조건·부정·구조 표현을 넣어도 단계로 해석하지 않는다', async () => {
  for (const titles of [
    ['여유가 있을 때만 치수 검사', '재확인 절차'],
    ['치수 검사 대신', '재확인 절차'],
    ['치수 검사 말고 재확인 절차', '기록'],
    ['치수 검사', '재확인 절차를 한 단계로'],
    ['치수 검사', '재확인 절차를 설명에만'],
  ]) {
    const said = '절단 뒤에 ' + titles.join('랑 ') + '를 녹여 줄래';
    assert.equal(await cardsForInsertion(said, addWithTitles(said, titles)), undefined, said);
  }
});

test('삽입 목록의 순서·누락·중복·합침·나눔·연쇄 오류를 거절한다', async () => {
  for (const titles of [
    ['재확인 절차', '치수 검사'], ['치수 검사'], ['치수 검사', '재확인 절차', '재확인 절차'],
    ['치수 검사랑 재확인 절차'], ['치수', '검사', '재확인 절차'],
  ]) {
    assert.equal(await cardsForInsertion(integrationRequest, addWithTitles(integrationRequest, titles)), undefined, titles.join(', '));
  }

  const proposal = addWithTitles(integrationRequest, ['치수 검사', '재확인 절차']);
  for (const where of ['before', 'branch', 'beside']) {
    assert.equal(await cardsForInsertion(integrationRequest, {
      ...proposal, steps: [proposal.steps[0], { ...proposal.steps[1], where }],
    }), undefined, where);
  }
  assert.equal(await cardsForInsertion(integrationRequest, {
    ...proposal, steps: [proposal.steps[0], { ...proposal.steps[1], of: 'r1' }],
  }), undefined);
});

test('도면·화면은 종속절로 처리하지 않고 원문 순서대로 삽입한다', async () => {
  const said = '절단 다음에 도면이랑 화면을 녹여 줄래?';
  const result = await cardsForInsertion(said, addWithTitles(said, ['도면', '화면']));
  assert.equal(result?.command.type, 'plan');
  assert.deepEqual(result.command.steps.map((step) => step.type === 'insert' && step.title), ['도면', '화면']);
});

test('한 발화의 동일 위치 넣어 줘 목록에도 조건·부정·합치기·역순·중복 검사를 적용한다', async () => {
  const titles = ['치수 검사', '재확인 절차'];
  const normal = '절단 뒤에 치수 검사랑 재확인 절차를 넣어 줘';
  for (const [said, proposed] of [
    ['절단 뒤에 치수 검사 말고 재확인 절차를 넣어 줘', titles],
    ['절단 뒤에 치수 검사랑 재확인 절차를 가능할 경우에만 넣어 줘', titles],
    ['절단 뒤에 치수 검사랑 재확인 절차를 한 단계로 넣어 줘', titles],
    [normal, [...titles].reverse()], [normal, [...titles, titles[1]]],
  ] as const) {
    assert.equal(await cardsForInsertion(said, addWithTitles(said, [...proposed])), undefined, said);
  }
  assert.equal((await cardsForInsertion(normal, addWithTitles(normal, titles)))?.command.type, 'plan');
  const single = '절단 뒤에 치수 검사 넣어 줘';
  assert.equal((await cardsForInsertion(single, addWithTitles(single, titles.slice(0, 1))))?.command.type, 'insert');
});

test('목록 조사의 글자와 겹친 제목은 유지하고 선택 문장은 단일 제목으로 만들지 않는다', async () => {
  const titles = ['검사 결과 확인', '재확인 절차'];
  for (const ending of ['녹여 줄래', '넣어 줘']) {
    const said = '절단 뒤에 검사 결과 확인이랑 재확인 절차를 ' + ending;
    const result = await cardsForInsertion(said, addWithTitles(said, titles));
    assert.equal(result?.command.type, 'plan', ending);
  }
  for (const title of ['치수 검사 또는 재확인 절차', '치수 검사나 재확인 절차', '도면과 화면']) {
    const said = '절단 뒤에 ' + title + '를 녹여 줄래';
    assert.equal(await cardsForInsertion(said, addWithTitles(said, [title])), undefined, said);
  }
});

test('둘째 삽입은 메모가 될 수 없고 앞에 넣은 첫 단계 뒤를 잇는다', async () => {
  const said = '용접 앞에 도면 및 화면을 녹여 줄래';
  const proposal = addWithTitles(said, ['도면', '화면']);
  const before = { ...proposal, refs: [{ ...proposal.refs[0], said: '용접', id: '@n2' }],
    steps: [{ ...proposal.steps[0], where: 'before' }, proposal.steps[1]] };
  const result = await cardsForInsertion(said, before);
  assert.equal(result?.command.type, 'plan');
  assert.deepEqual(result.command.steps.map((step) => step.type === 'insert' && [step.source, step.target]), [
    ['cut', 'weld'], ['$1', 'weld'],
  ]);
  assert.equal(await cardsForInsertion(said, { ...before, steps: [
    before.steps[0], { ...before.steps[1], kind: 'note' },
  ] }), undefined);
});

test('일반 단일 추가는 선택이나 복수 목록을 한 제목으로 묶을 수 없다', async () => {
  for (const title of ['치수 검사 또는 재확인 절차', '치수 검사랑 재확인 절차']) {
    const said = '절단 뒤에 ' + title + '를 넣어 줘';
    assert.equal(await cardsForInsertion(said, addWithTitles(said, [title])), undefined, said);
  }
});

test('접속 조사처럼 보이는 합성명사도 명시된 복수 목록의 제목으로 유지한다', async () => {
  const titles = ['검사결과 확인', '재확인 절차'];
  for (const ending of ['녹여 줄래', '넣어 줘']) {
    const said = '절단 뒤에 검사결과 확인이랑 재확인 절차를 ' + ending;
    const result = await cardsForInsertion(said, addWithTitles(said, titles));
    assert.equal(result?.command.type, 'plan', ending);
    assert.deepEqual(result.command.steps.map((step) => step.type === 'insert' && step.title), titles);
  }
});

test('일반 단일 추가에서 합성명사의 끝 글자만으로 목록을 판정하지 않는다', async () => {
  const said = '절단 뒤에 검사결과 확인을 넣어 줘';
  const result = await cardsForInsertion(said, addWithTitles(said, ['검사결과 확인']));
  assert.equal(result?.command.type, 'insert');
  assert.equal(result.command.title, '검사결과 확인');
});

test('일반 추가에서 택일 발화의 어느 한쪽도 모델이 고를 수 없다', async () => {
  const titles = ['치수 검사', '재확인 절차'];
  for (const conjunction of ['또는', '혹은', '아니면']) {
    const said = '절단 뒤에 치수 검사 ' + conjunction + ' 재확인 절차를 넣어 줘';
    for (const title of titles) {
      assert.equal(await cardsForInsertion(said, addWithTitles(said, [title])), undefined, said + ' / ' + title);
    }
  }
  const quoted = '절단 뒤에 “치수 검사” 또는 “재확인 절차”를 넣어 줘';
  assert.equal(await cardsForInsertion(quoted, addWithTitles(quoted, [titles[0]])), undefined);
});

test('일반 추가에서 원문의 명백한 목록은 전부 확인하고 모호한 제목은 유지한다', async () => {
  const said = '절단 뒤에 치수 검사랑 재확인 절차를 넣어 줘';
  assert.equal(await cardsForInsertion(said, addWithTitles(said, ['치수 검사'])), undefined);
  assert.equal(await cardsForInsertion(said, addWithTitles(said, ['재확인 절차'])), undefined);
  assert.equal((await cardsForInsertion(said, addWithTitles(said, ['치수 검사', '재확인 절차'])))?.command.type, 'plan');
  for (const title of ['검사결과 확인', '설계와 검토']) {
    const single = '절단 뒤에 ' + title + '를 넣어 줘';
    assert.equal((await cardsForInsertion(single, addWithTitles(single, [title])))?.command.type, 'insert', title);
  }
});

test('택일 추가는 위치 분석에 실패해도 한쪽 선택이나 제목 합침을 거절한다', async () => {
  const titles = ['치수 검사', '재확인 절차'];
  for (const placement of ['그럼 절단 뒤에', '절단 바로 뒤에', '절단뒤에', '절단 뒤']) {
    for (const operator of ['또는', '혹은', '아니면']) {
      const objects = titles.join(' ' + operator + ' ');
      const said = placement + ' ' + objects + '를 넣어 줘';
      for (const title of [...titles, objects]) {
        assert.equal(await cardsForInsertion(said, addWithTitles(said, [title])), undefined, said + ' / ' + title);
      }
    }
  }
});

test('명시적 보드 주소와 인용 제목의 택일 단어는 보호하고 주소 밖 택일을 거절한다', async () => {
  const name = '검사 또는 재작업';
  const board = { ...doc, nodes: doc.nodes.map((node) => node.id === 'cut' ? { ...node, title: name } : node) };
  async function tryInsertion(said: string, title: string) {
    const proposal = addWithTitles(said, [title]);
    const answer = reply({ acts: [ato('u9', 'command', said)], edit: {
      ...proposal, refs: [{ ...proposal.refs[0], said: name }],
    } });
    return (await fixture(said, {}, board).run(answer, answer)).edit;
  }
  assert.equal((await tryInsertion(name + ' 뒤에 치수 검사를 넣어 줘', '치수 검사'))?.command.type, 'insert');
  assert.equal(await tryInsertion(name + ' 뒤에 치수 검사 또는 재확인 절차를 넣어 줘', '치수 검사'), undefined);
  const quoted = '절단 뒤에 “치수 검사 또는 재확인 절차”를 넣어 줘';
  assert.equal((await cardsForInsertion(quoted, addWithTitles(quoted, ['치수 검사 또는 재확인 절차'])))?.command.type, 'insert');
});

test('원문 위치를 바로 읽지 못해도 모델이 합친 목록 제목을 막는다', async () => {
  const said = '일단 절단 뒤에 치수 검사랑 재확인 절차를 넣어 줘';
  assert.equal(await cardsForInsertion(said, addWithTitles(said, ['치수 검사랑 재확인 절차'])), undefined);
});

// The board of the public cases CF-D09 and CF-F08: one name twice, a branch and a line back.
const bracket: FlowDoc = {
  ...doc,
  nodes: [['cut', '절단'], ['weld', '용접'], ['check1', '검사'], ['grind', '연마'], ['paint', '도장'], ['dry', '건조'], ['check2', '검사'],
    ['pack', '포장'], ['ship', '출하'], ['rework', '재작업']].map(([id, title]) => normalizeNode({ id, title, kind: 'draft' })),
  edges: [['cut', 'weld'], ['weld', 'check1'], ['check1', 'grind', '합격'], ['grind', 'paint'], ['paint', 'dry'], ['dry', 'check2'], ['check2', 'pack'],
    ['pack', 'ship'], ['check1', 'rework', '불합격'], ['rework', 'weld']].map(([source, target, label = '']) => ({ id: source + '-' + target, source, target, label })),
};
const paintNext = '보드에서 ‘도장’ 다음은 ‘건조’입니다.', noWash = '‘세척’ 단계는 보드에 없습니다.';
/** Every node is pointed at, so all names were sent and only the check of the relation is left. */
const told = async (text: string, kind = 'opinion', board = bracket) => {
  const f = fixture('지금 흐름을 설명해 줘', { focus: board.nodes.map(({ id }) => id) }, board);
  const result = await f.run(reply({ say: [{ kind, text, about: [] }] }));
  assert.equal(f.calls.length, 1);
  assert.equal(result.edit, undefined);
  return result.say[0].text;
};

test('CF-F08 보드에 없는 공정을 사실로 말한 문장만 실제 연결로 바꾼다', async () => {
  const [valid, ghost, advice] = ['연마 다음에 도장을 하고, 도장 뒤에는 건조가 있습니다.', '도장 다음에 세척 공정이 있습니다.', '건조 시간이 길면 대기 중에 포장 준비를 당길 수 있습니다.'];
  assert.equal(await told([valid, ghost, advice].join(' ')), [valid, noWash + ' ' + paintNext, advice].join(' '));
  // The names that the public question sends along.
  const f = fixture('도장 쪽은 지금 어떻게 흘러가?', {}, bracket);
  const result = await f.run(reply({ say: [{ kind: 'opinion', text: [valid, ghost].join(' '), about: ['@n1', '@n2', '@n3'] }] }));
  assert.equal(result.say[0].text, [valid, noWash + ' ' + paintNext].join(' '));
});

test('없는 단계는 앞뒤와 어순이 달라도 사실로 남지 않는다', async () => {
  const before = '보드에서 ‘도장’ 앞은 ‘연마’입니다.';
  for (const [text, want] of [
    ['도장 다음 단계는 세척 공정입니다.', noWash + ' ' + paintNext],
    ['도장 다음에 ‘세척’이 있습니다.', noWash + ' ' + paintNext],
    ['현재 보드에서 도장 앞에는 세척 단계가 있습니다.', noWash + ' ' + before],
    ['세척 공정은 도장 다음에 있습니다.', noWash + ' ' + paintNext],
    ['세척 공정 다음에 도장이 있습니다.', noWash + ' ' + before],
    ['도장이 끝나면 세척 공정으로 넘어갑니다.', noWash + ' ' + paintNext],
    ['도장 다음에 고객 확인 절차가 있습니다.', '‘고객 확인’ 단계는 보드에 없습니다. ' + paintNext],
    ['도장 다음에 세척 공정이 있고, 건조 다음에 검사가 있습니다.', noWash + ' ' + paintNext + ' 건조 다음에 검사가 있습니다.'],
    ['도장 다음에 세척 공정이 있고, 온도 관리가 중요합니다.', noWash + ' ' + paintNext + ' 온도 관리가 중요합니다.'],
    ['도장 다음에 세척 공정이 있고, 건조 다음에 포장이 있습니다.', noWash + ' ' + paintNext + ' 보드에서 ‘건조’ 다음은 ‘검사’입니다.'],
    ['도장 다음에 세척 공정이 있고, 이 공정은 중요합니다.', noWash + ' ' + paintNext],
    ['도장과 건조 사이에 세척 공정이 있습니다.', noWash + ' 보드에서 ‘도장’ → ‘건조’ 선으로 바로 이어져 있습니다.'],
    ['도장 다음 공정이 세척 공정입니다!', noWash + ' ' + paintNext],
    ['연마 다음에 도장이 있고, 도장 다음에 세척 공정이 있습니다.', noWash + ' ' + paintNext],
    ['출하 다음에 세척 공정이 있습니다.', noWash + ' 보드에서 ‘출하’ 다음에 이어진 단계는 없습니다.'],
    // Which 검사 is meant is not known, so nothing is told about it.
    ['검사 다음에 세척 공정이 있습니다.', noWash],
  ]) assert.equal(await told(text), want, text);
});

test('있는 단계의 틀린 순서는 실제 다음·이전·분기로 고치고 맞는 문장은 그대로 둔다', async () => {
  for (const [text, want] of [
    ['도장 다음에 포장 공정이 있습니다.', paintNext],
    ['도장 다음은 포장입니다.', paintNext],
    ['건조 다음에 도장이 있습니다.', '보드에서 ‘건조’ 다음은 ‘검사’입니다.'],
    ['도장은 건조 다음에 있습니다.', '보드에서 ‘건조’ 다음은 ‘검사’입니다.'],
    ['연마 앞에는 도장이 있습니다.', '보드에서 ‘연마’ 앞은 ‘검사’ (합격)입니다.'],
    ['건조가 끝나면 포장으로 넘어갑니다.', '보드에서 ‘건조’ 다음은 ‘검사’입니다.'],
    ['도장 다음에 검사가 있습니다.', paintNext],
  ]) assert.equal(await told(text), want, text);
  for (const text of [
    '도장의 다음 단계는 건조입니다.', '도장 다음 공정은 건조입니다.', '연마와 건조 사이에 도장이 있습니다.', '도장이 끝나면 다음 단계로 넘어갑니다.',
    '도장 다음에 건조 공정이 있습니다.', '도장 다음은 건조입니다.', '도장 다음 단계는 건조입니다.', '건조는 도장 다음 단계입니다.', '도장 앞에는 연마가 있습니다.',
    '도장이 끝나면 건조로 넘어갑니다.', '건조 다음에 검사가 있습니다.', '검사 다음에 재작업이 있습니다.', '검사 다음에 연마가 있습니다.',
    '도장 뒤에는 포장이 있습니다.', '재작업이 끝나면 용접으로 이어집니다.', '도장 다음에 공정이 있습니다.', '도장 다음에 두 단계가 있습니다.', '도장 다음에 후속 공정이 있습니다.',
  ]) assert.equal(await told(text), text, text);
});

test('의견·가정·제안·질문·전언은 없는 이름이 들어 있어도 지우지 않는다', async () => {
  for (const text of [
    '도장 다음에 세척을 넣으면 좋겠습니다.', '도장 다음에 세척 공정이 있으면 불량이 줄 수 있습니다.', '도장 다음에 세척 공정이 있어야 합니다.', '도장 다음에 세척 공정이 있습니까?',
    '도장 다음에 소재가 식으면 작업을 이어 갑니다.', '도장 다음은 식히는 시간을 늘려 볼 만한 시점입니다.', '도장 다음에 확인할 점이 있습니다.', '도장 다음에 세척 공정이 없습니다.',
    '세척을 추가하면 도장 다음에 세척 공정이 있습니다.', '메모에는 도장 다음에 세척 공정이 있다고 적혀 있습니다.', '메모를 따르면 도장 다음에 세척 공정이 있습니다.',
    '세척을 추가하고, 도장 다음에 세척 공정이 있습니다.', '세척한 다음에 도장이 있습니다.', '도장이 끝나면 안정 상태로 넘어갑니다.',
    '도장은 품질 저하로 이어집니다.', '이 공정 다음은 건조입니다.', '그 다음은 결론입니다.', '도장 다음 단계는 품질에 중요합니다.',
  ]) assert.equal(await told(text), text, text);
  const assumed = '도장 다음에 세척 공정이 있습니다.';
  assert.equal(await told(assumed, 'assumption'), assumed);
});

test('단계인지 의견인지 알 수 없으면 문장을 그대로 두고 단계로 부른 없는 이름만 고친다', async () => {
  for (const text of ['도장 다음은 세척입니다.', '도장 다음에 세척이 있습니다.', '도장이 끝나면 세척으로 넘어갑니다.', '도장 다음에 중요한 공정이 있습니다.'])
    assert.equal(await told(text), text, text);
  // Nobody said after what.
  assert.equal(await told('그 다음에 세척 공정이 있습니다.'), noWash);
  // A part of a name on the board is no unknown step.
  const long = { ...bracket, nodes: bracket.nodes.map((node) => node.id === 'dry' ? { ...node, title: '열풍 건조' } : node) };
  assert.equal(await told('도장 다음에 열풍 공정이 있습니다.', 'opinion', long), '도장 다음에 열풍 공정이 있습니다.');
});

test('gServer / 작업·과정·항목이라는 말만으로는 보드에 없는 단계라고 지우지 않는다', async () => {
  for (const text of ['도장 앞에는 준비 작업이 있습니다.', '출하 뒤에는 정리 작업이 있습니다.', '도장과 건조 사이에 대기 과정이 있습니다.', '포장 뒤에는 점검 항목이 있습니다.'])
    assert.equal(await told(text), text, text);
  for (const text of ['도장 다음에 반복 작업이 있습니다.', '도장이 끝나면 마무리 작업으로 넘어갑니다.'])
    assert.equal(await told(text), text, text);
  // The names of the board are still compared.
  assert.equal(await told('도장 다음 작업은 건조입니다.'), '도장 다음 작업은 건조입니다.');
  assert.equal(await told('도장 다음에 포장 작업이 있습니다.'), paintNext);
});

test('gServer / 앞·뒤·사이에 있다는 말의 한 낱말은 단계 이름으로 보지 않는다', async () => {
  for (const text of [
    '도장과 건조 사이에 공백이 있습니다.', '연마와 도장 사이에 차이가 있습니다.', '도장 뒤에는 냄새가 있습니다.', '건조 앞에는 대기가 있습니다.',
    '연마 앞에는 이유가 있고, 도장 앞에는 준비가 있습니다.', '포장 뒤에는 기록이 있습니다.', '도장이 끝나면 결국 비용으로 넘어갑니다.',
  ]) assert.equal(await told(text), text, text);
  // Called a step or quoted like a name, it is still checked on every side.
  assert.equal(await told('도장 뒤에는 세척 공정이 있습니다.'), noWash + ' ' + paintNext);
  assert.equal(await told('도장과 건조 사이에 ‘세척’이 있습니다.'), noWash + ' 보드에서 ‘도장’ → ‘건조’ 선으로 바로 이어져 있습니다.');
});

test('CF-D09 사용자가 말한 이름이 든 이유는 남기고 틀린 연결은 묻는 단계의 실제 앞으로 고친다', async () => {
  const before = [{ ...turn('u3', '그럼 도장은?'), state: 'answered' as const }];
  const said = '건조가 끝나면 포장으로 넘어갑니다. 마른 뒤에 싸야 도장이 상하지 않습니다.';
  for (const extra of [{ before }, { before, withheld: ['dry'] }] as Partial<SubmarineDialogueRequest>[]) {
    const f = fixture('포장은?', extra, bracket);
    const result = await f.run(() => reply({ say: [{ kind: 'opinion', text: said,
      about: [JSON.parse(f.calls[0][0].context).board.nodes.find(({ title }: { title: string }) => title === '포장').id] }] }));
    assert.equal(f.calls.length, 1);
    assert.equal(result.say[0].text, '보드에서 ‘포장’ 앞은 ‘검사’입니다. 마른 뒤에 싸야 도장이 상하지 않습니다.');
    assert.deepEqual([...result.say[0].nodes].sort(), ['check2', 'pack']);
  }
  // Nobody said the name, or the person withheld the node: a reason that claims no relation stays, and the wrong relation still goes.
  const advice = '포장 전에 상자 수량을 맞춰 두면 좋습니다.';
  for (const extra of [{}, { before, withheld: ['paint'] }]) {
    const other = await fixture('포장은?', extra, bracket).run(reply({ say: [{ kind: 'opinion', text: said + ' ' + advice, about: ['@n2'] }] }));
    assert.equal(other.say[0].text.replace(/\s+/g, ' '), '보드에서 ‘포장’ 앞은 ‘검사’입니다. 마른 뒤에 싸야 도장이 상하지 않습니다. ' + advice);
    assert.ok(!other.say[0].nodes.includes('paint'));
  }
});

test('모든 단계 쌍에서 바로 다음이라는 말은 그 선이 있을 때만 남는다', async () => {
  const titles = [...new Set(bracket.nodes.map(({ title }) => title))], ids = (title: string) => bracket.nodes.filter((node) => node.title === title).map(({ id }) => id);
  for (const from of titles) for (const to of titles) {
    const real = bracket.edges.some(({ source, target }) => ids(from).includes(source) && ids(to).includes(target));
    const gives = '가이'[Number((to.charCodeAt(to.length - 1) - 0xAC00) % 28 > 0)];
    for (const text of [from + ' 바로 다음에 ' + to + gives + ' 있습니다.', from + ' 다음 단계는 ' + to + '입니다.', to + gives + ' ' + from + ' 다음에 있습니다.']) {
      // Neither end of 검사 → 검사 tells which one is meant.
      if (from === '검사' && to === '검사') continue;
      assert.equal((await told(text)) === text, real, text);
    }
  }
});

test('범위 2의 답에서도 없는 단계를 말한 문장만 빠지고 실제 연결을 말한다', async () => {
  const advice = '온도를 먼저 확인하세요.';
  const answer = await reasonSubmarine({ doc: bracket, request: { rev: 7, text: '도장은 왜 필요해?', focus: [], history: [] }, signal: new AbortController().signal }, async ({ context }) => {
    const { id } = JSON.parse(context).board.nodes.find((node: { title: string }) => node.title === '도장');
    return { text: JSON.stringify({ act: 'answer', refs: [{ as: 'r1', said: '도장', by: 'board', id, beside: null }], steps: [], excluded: [], facts: [], options: [],
      text: '도장 다음에 세척 공정이 있습니다. ' + advice }), model: 'fixture', elapsedMs: 2 };
  });
  assert.doesNotMatch(answer.text, /세척/);
  assert.ok(answer.text.includes(paintNext) && answer.text.endsWith(advice), answer.text);
});

test('gServer / 이름이 바뀐 뒤 앞말을 이어 물어도 새 이름과 새 이웃으로 답한다', async () => {
  const edited: FlowDoc = { ...doc, flow: { ...doc.flow, rev: 9 },
    nodes: [...doc.nodes.map((node) => node.id === 'weld' ? { ...node, title: '레이저 용접' } : node), normalizeNode({ id: 'cool', title: '냉각', kind: 'draft' })],
    edges: [...doc.edges.filter(({ id }) => id !== 'line2'), { id: 'line2', source: 'weld', target: 'cool', label: '' }, { id: 'line4', source: 'cool', target: 'check', label: '' }] };
  const f = fixture('방금 그 단계 다음은 이제 뭐야?', { rev: 9, now: [{ ...turn('u3', '방금 그 단계 다음은 이제 뭐야?'), rev: 9 }],
    opening: { id: 'u1', text: '용접 다음에 뭐가 있지?' },
    before: [{ id: 'a2', to: ['u1'], rev: 7, nodes: ['check'], text: '‘용접’ 다음에는 ‘검수’가 있습니다.' }] }, edited);
  const text = '레이저 용접 다음은 이제 냉각입니다.';
  const result = await f.run(() => {
    const { nodes } = JSON.parse(f.calls[0][0].context).board, id = (title: string) => nodes.find((node: { title: string }) => node.title === title)?.id;
    return reply({ say: [{ kind: 'opinion', text, about: [id('레이저 용접'), id('냉각')] }] });
  });
  assert.equal(result.say[0].text, text);
  assert.deepEqual(result.say[0].nodes, ['weld', 'cool']);
});

test('gWhole / 틀린 연결을 보드 사실로 바꾸면 근거 노드도 그 사실의 노드로 맞춘다', async () => {
  const wrong = '건조가 끝나면 포장으로 넘어갑니다.';
  const shown = async (question: string, text: string, names: readonly string[], extra: Partial<SubmarineDialogueRequest> = {}, board = bracket) => {
    const f = fixture(question, extra, board);
    const result = await f.run(() => {
      const { nodes } = JSON.parse(f.calls[0][0].context).board;
      return reply({ say: [{ kind: 'opinion', text, about: names.map((name) => nodes.find(({ title }: { title: string }) => title === name).id) }] });
    });
    assert.equal(f.calls.length, 1);
    return { text: result.say[0].text, nodes: [...result.say[0].nodes].sort(), last: result.say[0].nodes.at(-1) };
  };
  // The public case: the model points at what it told wrongly.
  assert.deepEqual(await shown('포장은?', wrong + ' 마른 뒤에 싸야 도장이 상하지 않습니다.', ['건조', '포장']),
    { text: '보드에서 ‘포장’ 앞은 ‘검사’입니다. 마른 뒤에 싸야 도장이 상하지 않습니다.', nodes: ['check2', 'pack'], last: 'pack' });
  // The end of a sentence hides no name, and an answer that points at nothing gets the nodes of the fact as well.
  assert.deepEqual((await shown('도장은?', '도장 다음은 포장입니다.', ['도장', '포장'])).nodes, ['dry', 'paint']);
  assert.deepEqual((await shown('도장은?', '도장 다음은 포장입니다.', [])).nodes, ['dry', 'paint']);
  // What another sentence still speaks of, or what no replaced sentence named, stays.
  assert.deepEqual((await shown('포장은?', wrong + ' 건조 시간을 재 두세요.', ['건조', '포장', '출하'])).nodes, ['check2', 'dry', 'pack', 'ship']);
  // A step that is not on the board has no node, and its place has.
  assert.deepEqual((await shown('도장은?', '도장 다음에 세척 공정이 있습니다.', ['도장'])).nodes, ['dry', 'paint']);
  // The screen goes on with the last node: what the relation is about, and not the last one that the model wrote.
  assert.equal((await shown('도장은?', '연마 다음에 도장이 있습니다. 도장 다음에 세척 공정이 있습니다.', ['연마', '도장', '건조'])).last, 'paint');
  // A withheld node is never pointed at.
  assert.deepEqual((await shown('포장은?', wrong, ['건조', '포장'], { withheld: ['check2'] })).nodes, ['pack']);
  // Nothing was replaced, so the nodes of the model stay as they are.
  assert.deepEqual((await shown('포장은?', '검사가 끝나면 포장으로 넘어갑니다.', ['건조', '포장'])).nodes, ['dry', 'pack']);
});

test('gServer / 되살려 달라는 정해진 말은 모델이 되살리기를 빠뜨려도 원래 질문으로 돌아간다', async () => {
  const text = '아까 물어본 거 다시 답해 줘', guess = reply({ say: [{ kind: 'opinion', text: '도장 단계를 먼저 하면 막이 깎입니다.', about: [] }] });
  const withheld = ['paint'], f = fixture(text, { stopped: { words: true, card: false }, withheld });
  const result = await f.run(guess);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(result.restore, { what: 'words', quote: text });
  assert.doesNotMatch(JSON.stringify(result), /도장/);
  assert.equal(result.edit, undefined);
  // Nothing was stopped, another form, or an answer that stands: the model alone decides.
  await assert.rejects(fixture(text, { withheld }).run(guess, guess));
  await assert.rejects(fixture('그 질문 말인데 어떨까?', { stopped: { words: true, card: false }, withheld }).run(guess, guess));
  assert.equal((await fixture(text, { stopped: { words: true, card: false } }).run(reply())).restore, undefined);
});

test('gServer / 보내지 않은 이름만 쓴 답은 까닭을 알려 한 번 다시 받고 그 이름은 어디에도 싣지 않는다', async () => {
  const f = fixture('절단이 오래 걸려. 방법이 있을까?', { withheld: ['paint'] });
  const result = await f.run(reply({ say: [{ kind: 'opinion', text: '도장 단계를 줄이는 쪽이 남습니다.', about: [] }] }), reply());
  assert.equal(result.say[0].text, opinion);
  assert.match(f.calls[1][0].instructions, /자료에 없는 단계/);
  assert.doesNotMatch(f.calls[1][0].instructions + f.calls[1][0].context + JSON.stringify(result), /도장/);
  // Calling it a step or quoting it is a claim about the board, also when it is not the only sentence.
  const guarded = await fixture('절단이 오래 걸려. 방법이 있을까?', { withheld: ['paint'] })
    .run(reply({ say: [{ kind: 'opinion', text: '‘도장’에 시간이 많이 듭니다. ' + opinion, about: [] }] }), '{');
  assert.equal(guarded.say[0].text, opinion);
  const broken = fixture('절단이 오래 걸려. 방법이 있을까?');
  await broken.run('{', reply());
  assert.match(broken.calls[1][0].instructions, /JSON을 읽지 못했습니다/);
});

// ---------------- 상담 문장과 보드 이름 ----------------
const farm: FlowDoc = { ...doc,
  nodes: ['물 주기', '수확', '선별', '포장', '출하'].map((title, index) => normalizeNode({ id: 'f' + index, title, kind: 'draft' })),
  edges: [0, 1, 2, 3].map((index) => ({ id: 'fl' + index, source: 'f' + index, target: 'f' + (index + 1), label: '' })) };
/** Seventy more steps come first, so that the names of the farm are not sent. */
const crowded: FlowDoc = { ...farm,
  nodes: [...Array.from({ length: 70 }, (_, index) => normalizeNode({ id: 'x' + index, title: '창고 칸 ' + index, kind: 'draft', x: index * 10 })), ...farm.nodes.map((node) => ({ ...node, x: 9000 }))],
  edges: [...farm.edges, ...Array.from({ length: 69 }, (_, index) => ({ id: 'xl' + index, source: 'x' + index, target: 'x' + (index + 1), label: '' }))] };
const say = (text: string, more: Record<string, unknown> = {}) => reply({ say: [{ kind: 'opinion', text, about: [] }], ...more });

test('gWhole / 보내지 않은 이름과 같은 낱말이 든 조언은 지우지 않고 다시 묻지도 않는다', async () => {
  for (const text of ['수확 날을 사흘 늦추면 값이 오를 수 있습니다.', '포장 끈이 헐거우면 돌아오는 물건이 늘어납니다.', '물 주기 시간을 새벽으로 옮기세요. 낮에는 금방 마릅니다.', '사람이 모자라면 선별부터 맡기세요.']) {
    for (const [board, extra] of [[crowded, { focus: ['x3'] }], [farm, { withheld: farm.nodes.map(({ id }) => id) }]] as const) {
      const f = fixture('요즘 일손이 모자라', { ...extra, focus: 'focus' in extra ? [...extra.focus] : [], withheld: 'withheld' in extra ? [...extra.withheld] : [] }, board);
      const result = await f.run(say(text));
      assert.doesNotMatch(f.calls[0][0].context, /수확|선별/);
      assert.equal(result.say[0].text, text);
      assert.deepEqual(result.say[0].nodes, []);
    }
  }
});

test('gWhole / 보내지 않은 노드의 자리를 단정하거나 가린 노드를 단계로 부른 문장만 빼고 한 번 다시 묻는다', async () => {
  const advice = '상자를 미리 접어 두세요.';
  for (const [text, extra, board] of [
    ['출하는 창고 칸 3 다음에 있습니다.', { focus: ['x3'] }, crowded], ['수확이 끝나면 출하로 넘어갑니다.', { focus: ['x3'] }, crowded], ['선별은 포장 다음에 있습니다.', { focus: ['x3'] }, crowded],
    ['‘선별’에 시간이 많이 듭니다.', { withheld: ['f2'] }, farm], ['선별 단계에 시간이 많이 듭니다.', { withheld: ['f2'] }, farm],
  ] as const) {
    const given: Partial<SubmarineDialogueRequest> = { focus: 'focus' in extra ? [...extra.focus] : [], withheld: 'withheld' in extra ? [...extra.withheld] : [] };
    const f = fixture('요즘 일손이 모자라', given, board), better = '짧은 일부터 나눠 맡기세요.';
    const result = await f.run(say(text + ' ' + advice), say(better));
    assert.equal(f.calls.length, 2, text);
    assert.match(f.calls[1][0].instructions, /보여 주지 못했습니다/);
    assert.equal(f.calls[1][0].context, f.calls[0][0].context);
    assert.doesNotMatch(f.calls[1][0].instructions, /선별|수확|출하/);
    assert.equal(result.say[0].text, better);
    // Losing it again keeps what could be shown the first time.
    const again = fixture('요즘 일손이 모자라', given, board);
    assert.equal((await again.run(say(text + ' ' + advice), say(text + ' 다른 말입니다.'))).say[0].text, advice);
  }
});

test('gWhole / 문장을 다시 받아도 처음의 카드는 그대로 두고 모르는 별칭은 끝까지 싣지 않는다', async () => {
  const first = { ...reply({ acts: [ato('u9', 'command', command)], edit: edit() }), say: [{ kind: 'opinion', text: opinion + ' @n88을 보세요.', about: [] }] };
  const f = fixture(), result = await f.run(first, say('치수부터 재면 됩니다.'));
  assert.equal(f.calls.length, 2);
  assert.equal(result.say[0].text, '치수부터 재면 됩니다.');
  assert.equal(result.edit?.command.type, 'insert');
  const failed = fixture();
  const kept = await failed.run(first, '{');
  assert.equal(kept.say[0].text, opinion);
  assert.ok(kept.edit);
  assert.doesNotMatch(JSON.stringify(kept), /@n88/);
});

test('gWhole / 옳은 관계와 의견에는 아무것도 덧붙이지 않고 따옴표나 단계로 부른 없는 이름만 고친다', async () => {
  for (const text of ['수확 다음에 피로가 있습니다.', '포장 다음은 속도입니다.', '선별이 늦으면 손실로 이어집니다.', '출하가 끝나면 한숨으로 넘어갑니다.', '수확 다음에 중요한 단계가 있습니다.', '선별 앞에는 물건을 옮기는 단계가 있습니다.', '수확 다음에 확인 작업이 있습니다.', '물 주기 다음은 수확입니다.'])
    assert.equal(await told(text, 'opinion', farm), text);
  for (const [text, name, real] of [
    ['수확 다음에 저온 저장 공정이 있습니다.', '저온 저장', '보드에서 ‘수확’ 다음은 ‘선별’입니다.'],
    ['포장 앞에는 ‘세척’이 있습니다.', '세척', '보드에서 ‘포장’ 앞은 ‘선별’입니다.'],
    ['품질 검사 단계는 출하 앞에 있습니다.', '품질 검사', '보드에서 ‘출하’ 앞은 ‘포장’입니다.'],
  ]) assert.equal(await told(text, 'opinion', farm), '‘' + name + '’ 단계는 보드에 없습니다. ' + real);
});

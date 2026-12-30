import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { appLocales, type AppLocale } from '@aflow/core';
import { createElement, isValidElement, type ChangeEvent, type FormEvent, type InputHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import pack from '../../core/src/locales/subui.ts';
import { getAppLocale, getSpeechChoice, setAppLocale, setSpeechLocale, ui } from './i18n.ts';
import { answerBoard } from './submarineAnswer.ts';
import { cardButton, cardPress, READ } from './submarineCard.ts';
import { readCommand, usesCommands } from './submarineCommands.ts';
import { DIALOGUE_SCOPE, dialogueTitle, lunaLabel, lunaScope, talkScope } from './submarineLuna.ts';
import { place, placeOptionLabel } from './submarinePlace.ts';
import { editStates } from './submarineSide.ts';
import type { SubmarineActions } from './SubmarineBar.tsx';
import type { SubmarineSession, SubmarineView } from './submarineSession.ts';
import type { BoardView } from './submarineTarget.ts';

const hooks = registerHooks({ load: (url, context, next) => url.endsWith('.css') ? { format: 'module', shortCircuit: true, source: '' } : next(url, context) });
const { SubmarineBar } = await import('./SubmarineBar.tsx');
hooks.deregister();

function inLocale<T>(locale: AppLocale, run: () => T): T {
  const old = getAppLocale();
  try { setAppLocale(locale); return run(); }
  finally { setAppLocale(old); }
}

const nothing = () => {};
const snapshot = { level: 0, text: '', guess: '', speaking: false, settling: false };
const sound: SubmarineSession['sound'] = { view: () => snapshot, subscribe: () => nothing };
const actions: SubmarineActions = {
  send: nothing, listen: nothing, mute: nothing, choose: nothing, resume: nothing, luna: nothing, withdrawSaid: nothing,
  forgetNote: nothing, askAgain: nothing, confirm: nothing, cancel: nothing, again: nothing, stop: nothing, undo: nothing, leave: nothing, takeOver: nothing,
};
const base: SubmarineView = {
  on: true, starting: false, phase: 'idle', say: '', tone: 'plain', choices: [], resumable: false, points: [], lock: 'idle',
  live: false, halted: false, turn: 'turn:42', mic: 'off', speaking: false, queued: 0, canUndo: false, fresh: false, elsewhere: false,
};
const render = (view: SubmarineView) => renderToStaticMarkup(createElement(SubmarineBar, { view, sound, act: actions }));

test('every Submarine translation has the same arguments as the Korean key', () => {
  const slots = (value: string) => [...new Set(value.match(/\{\d+\}/g))].sort();
  for (const [source, row] of Object.entries(pack)) {
    assert.equal(row.length, appLocales.length - 1, source);
    for (const translated of row) {
      assert.ok(translated.trim() || source === ', ', source);
      assert.deepEqual(slots(translated), slots(source), source);
    }
  }
});

test('Submarine consent and edit controls render in all seven locales without changing content or model identifiers', () => {
  const labels = [
    ['동의하고 시작', '확정하기', '취소'],
    ['Agree and start', 'Confirm', 'Cancel'],
    ['同意して開始', '確定', 'キャンセル'],
    ['同意并开始', '确认', '取消'],
    ['同意並開始', '確認', '取消'],
    ['Aceptar e iniciar', 'Confirmar', 'Cancelar'],
    ['Accepter et démarrer', 'Confirmer', 'Annuler'],
  ];
  const proposal = { id: 'p-17', turn: base.turn, summary: '서브마린', lines: ['취소'], ways: [], keeps: false,
    texts: [{ name: '가정 {0} 取消訂單', was: '보내기', now: '저장해', lead: '', tail: '' }] };
  const before = structuredClone(proposal), model = 'example/{1}';
  for (const [i, locale] of appLocales.entries()) inLocale(locale, () => {
    const consent = render({ ...base, on: false, asking: { model, name: model, vendor: 'Fixture {0}' } });
    const card = render({ ...base, phase: 'confirm', say: proposal.summary, proposal });
    const [agree, confirm, cancel] = labels[i];
    for (const text of [agree, model, 'Fixture {0}']) assert.ok(consent.includes(text), locale + ': ' + text);
    for (const text of [confirm, cancel, '서브마린', '취소', '가정 {0} 取消訂單', '보내기', '저장해'])
      assert.ok(card.includes(text), locale + ': ' + text);
    assert.equal(card.includes('Agree and start'), false);
    assert.deepEqual(proposal, before);
    assert.ok(dialogueTitle(model).includes(model));
    assert.ok(lunaScope().some(([, text]) => text.includes('gpt-6-luna')));
    assert.ok(ui(DIALOGUE_SCOPE.items[2]).includes('60'));
    assert.ok(ui(DIALOGUE_SCOPE.items[2]).includes('100'));
  });
});

test('status and action labels retain their own meanings across the combined catalogs', () => {
  inLocale('en', () => {
    assert.equal(ui('확정하기'), 'Confirm');
    assert.equal(ui('확정'), 'Confirmed');
    assert.equal(ui('되돌림'), 'Loop');
    assert.equal(editStates.undone, 'Undone');
    assert.equal(ui('일시 정지'), 'Paused');
  });
  for (const locale of appLocales) inLocale(locale, () => {
    const consent = new Map(talkScope({ model: 'fixture-model', name: 'Fixture', vendor: 'Fixture' }));
    assert.ok(consent.get(ui('거두기'))?.includes(ui('동의 거두기')), locale);
  });
});

test('an English screen can quote the Korean voice save command', () => {
  const speech = getSpeechChoice();
  try {
    setSpeechLocale('ko-KR');
    inLocale('en', () => {
      const summary = '사용자 초안';
      const html = render({ ...base, phase: 'confirm', say: summary, proposal: { id: 'p', turn: base.turn, summary, lines: [], ways: [], keeps: false },
        talk: { model: 'fixture-model', vendor: 'Fixture', name: 'Fixture', opening: false } });
      assert.ok(html.includes('Say “저장해” to save.'));
    });
  } finally { setSpeechLocale(speech); }
});

test('the voice save hint and typed edit examples match the command grammar', () => {
  for (const locale of appLocales) {
    if (!usesCommands(locale)) continue;
    inLocale(locale, () => {
      assert.deepEqual(readCommand(ui('저장해'), locale), { kind: 'affirm', explicit: true }, locale);
      assert.equal(readCommand(ui('이거 이름을 예약금 확인으로 바꿔 줘'), locale)?.kind, 'rename', locale);
      assert.equal(readCommand(ui('이거 뒤에 제작 일정 잡기 추가해 줘'), locale)?.kind, 'after', locale);
    });
  }
});

test('switching the UI locale changes the connection labels but retains the title, edge IDs and card binding', () => {
  const board: BoardView = { id: 'b', nodes: [{ id: 'a', title: '제목 없음', kind: 'draft' }, { id: 'b', title: '', kind: 'draft' }],
    edges: [{ id: 'e1', source: 'a', target: 'b', label: '취소' }, { id: 'e2', source: 'a', target: 'b', label: '취소' }] };
  const draft = { kind: 'insert' as const, from: 'a', to: 'b', title: '放送 {0}' };
  const result = inLocale('ko', () => place(draft, board));
  assert.equal(result.ask, '두 노드 사이에 선이 2개입니다. 어느 선에 넣을까요?');
  assert.deepEqual(result.options?.map(option => placeOptionLabel(option)),
    ['제목 없음 → 제목 없음 (취소) · 1번째 선', '제목 없음 → 제목 없음 (취소) · 2번째 선']);
  let now = 10;
  const press = cardPress(() => now), card = { id: 'proposal:44', turn: base.turn };
  const accepted: string[] = [];
  press.show(card);
  cardButton(press, card, () => assert.fail('pointerdown cannot accept'), () => assert.fail('card binding changed')).onPointerDown();
  inLocale('fr', () => {
    assert.deepEqual(result.options?.map(placeOptionLabel),
      ['제목 없음 → Sans titre (취소) · Connexion 1', '제목 없음 → Sans titre (취소) · Connexion 2']);
    const next = place(draft, board);
    assert.match(next.ask ?? '', /2 connexions/);
    assert.deepEqual(next.options, result.options);
    assert.deepEqual(next.draft, draft);
    assert.equal(editStates.open, 'En attente de confirmation');
    assert.equal(lunaLabel({ model: 'fixture/{0}', elapsedMs: 1300 }, 'fixture/{0}'), 'fixture/{0} · 1,3 s');
    now += READ;
    press.show({ ...card });
    cardButton(press, card, value => accepted.push(value.id!), () => assert.fail('card binding changed')).onClick({ detail: 1 });
  });
  assert.deepEqual(accepted, [card.id]);
});

test('a Korean graph question answers in the app language and keeps the board’s node titles literal', () => {
  const board: BoardView = { id: 'b', nodes: [{ id: 'a', title: '저장해', kind: 'draft' }, { id: 'b', title: '取消訂單 {0}', kind: 'draft' }],
    edges: [{ id: 'e1', source: 'a', target: 'b' }] };
  const read = () => answerBoard({ board: 'b', locale: 'ko', text: '이 다음엔 뭐가 있어?', from: 0, to: 1, pointing: [] }, board, { last: 'a', done: [], waiting: 0 });
  assert.equal(inLocale('en', () => read()?.say), '“저장해” is followed by “取消訂單 {0}”.');
  assert.deepEqual(inLocale('en', () => read()?.nodes), ['b']);
  assert.match(inLocale('ko', () => read()?.say) ?? '', /^‘저장해’ 다음에는 ‘取消訂單 \{0\}’/);
});

test('CJK composition Enter and submit are ignored until the text commits', () => {
  const sent: string[] = [];
  let input: InputHTMLAttributes<HTMLInputElement> | undefined;
  let submit: ((event: FormEvent<HTMLFormElement>) => void) | undefined;
  let seeded = false;
  const draft = '取消訂單';
  function visit(node: ReactNode): void {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!isValidElement<{ children?: ReactNode; onSubmit?: typeof submit }>(node)) return;
    if (node.type === 'input') input = node.props as InputHTMLAttributes<HTMLInputElement>;
    if (node.type === 'form') submit = node.props.onSubmit;
    visit(node.props.children);
  }
  function Probe() {
    const elements = SubmarineBar({ view: base, sound, act: { ...actions, send: text => sent.push(text) } });
    visit(elements);
    if (!seeded) {
      seeded = true;
      input?.onChange?.({ target: { value: draft } } as ChangeEvent<HTMLInputElement>);
    }
    return elements;
  }
  inLocale('zh-Hant', () => renderToStaticMarkup(createElement(Probe)));
  assert.equal(input?.value, draft);
  assert.ok(input?.onCompositionStart && input.onCompositionEnd && input.onKeyDown && submit);
  let blocked = 0;
  const enter = (code: number, isComposing: boolean) => input!.onKeyDown!({ key: 'Enter', nativeEvent: { keyCode: code, isComposing },
    preventDefault: () => { blocked++; } } as ReactKeyboardEvent<HTMLInputElement>);
  input.onCompositionStart({} as Parameters<typeof input.onCompositionStart>[0]);
  enter(13, true);
  submit({ preventDefault: nothing } as FormEvent<HTMLFormElement>);
  input.onCompositionEnd({} as Parameters<typeof input.onCompositionEnd>[0]);
  enter(229, false);
  assert.equal(blocked, 2);
  assert.deepEqual(sent, []);
  enter(13, false);
  submit({ preventDefault: nothing } as FormEvent<HTMLFormElement>);
  assert.equal(blocked, 2);
  assert.deepEqual(sent, [draft]);
});

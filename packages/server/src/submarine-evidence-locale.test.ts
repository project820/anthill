import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { appLocales, tr, type AppLocale, type FlowDoc, type SpeechLocale } from '@aflow/core';
import { catalogs } from '../../core/src/messages.ts';
import pack from '../../core/src/locales/submarine-extra.ts';
import { withLocale } from './language.ts';
import { converseSubmarine, type DialogueInput } from './submarine-dialogue.ts';
import { ordinals, spokenOptionNumber } from './submarine-evidence.ts';
import { askModel, checkedProfile, failure, LUNA, LunaError } from './submarine-luna.ts';
import { NorthpoleRegistry, northpoleSettings } from './submarine-registry.ts';

const choices = [
  ['en', 'Choose the second option, please!', 'second option', 'Do not use option 2', 'option 2 or option 3'],
  ['ja', '２番目を選んでください', '２番目', '２番目を選ばないで', '２番目か３番目'],
  ['zh-Hans', '请选择第二项', '第二项', '不要选第二项', '第二项或第三项'],
  ['zh-Hant', '請選第二項', '第二項', '不要選第二項', '第二項或第三項'],
  ['es', 'Elige la segunda opción', 'segunda opción', 'No elijas la segunda opción', 'la segunda o la tercera opción'],
  ['fr', 'Choisissez la deuxième option', 'deuxième option', 'Ne choisissez pas la deuxième option', 'la deuxième ou la troisième option'],
] as const;

test('numbered responses preserve the original offset in six additional writing variants', () => {
  for (const [locale, text, said, negated, alternatives] of choices) {
    assert.deepEqual(ordinals(text, locale), [{ number: 2, said, at: text.indexOf(said) }], locale);
    assert.equal(spokenOptionNumber(text, locale), 2, locale);
    assert.equal(spokenOptionNumber('２', locale), 2, locale);
    assert.equal(spokenOptionNumber(text + '？', locale), undefined, locale);
    assert.equal(spokenOptionNumber(negated, locale), undefined, locale);
    assert.equal(spokenOptionNumber(alternatives, locale), undefined, locale);
  }
  assert.deepEqual(ordinals('두 번째'), [{ number: 2, said: '두 번째', at: 0 }]);
  assert.deepEqual(ordinals('21st century', 'en'), []);
  assert.deepEqual(ordinals('Version2nd', 'en'), []);
});

const doc: FlowDoc = {
  flow: { id: 'fake', title: 'Fixture', layout: 'LR', rev: 4, created_at: '', updated_at: '', mode: 'concept', arrange: 'free' },
  nodes: [], edges: [],
};
async function choose(locale: AppLocale, text: string, pick: number, speech?: SpeechLocale) {
  const input: DialogueInput = {
    doc, now: () => doc, signal: new AbortController().signal,
    consent: { scope: 3, model: 'fixture', active: () => true },
    request: {
      rev: 4, v: 1, now: [{ id: 'u1', text, rev: 4, nodes: [], state: 'open', allowed: true }],
      before: [], hidden: 0, notes: [], events: [], pairs: [], focus: [], withheld: [],
    },
    attestation: {
      event: () => false, note: () => false, open: () => ({
        rev: 4, asked: true, open: { about: 'offer', numbers: true, choices: [
          { number: 1, title: '원문 {0}', command: { type: 'add', kind: 'draft', title: '원문 {0}' } },
          { number: 2, title: '최종 검토', command: { type: 'add', kind: 'draft', title: '최종 검토' } },
        ] },
      }),
    },
  };
  return withLocale(locale, () => converseSubmarine(input, async ({ context }) => ({
    model: 'fixture', elapsedMs: 1, text: JSON.stringify({
      acts: [{ id: JSON.parse(context).now[0].id, act: 'command', quote: text }],
      say: [{ kind: 'opinion', text: 'Fixture reply.', about: [] }], facts: [], options: [],
      edit: { continue: { pick, accept: false, title: null, place: null }, evidence: { quote: text } },
      ask: null, offer: [], withdraw: null, restore: null, memory: [],
    }),
  })), speech);
}

test('an attested numbered proposal requires the current positive choice in that language', async () => {
  for (const [locale, text, , negated, alternatives] of choices) {
    const accepted = await choose(locale, text, 2);
    assert.deepEqual(accepted.edit?.command, { type: 'add', kind: 'draft', title: '최종 검토' }, locale);
    assert.equal(accepted.edit?.evidence.quote, text, locale);
    for (const [spoken, wrong] of [[text, 1], [negated, 2], [alternatives, 2], [text + '？', 2], ['“2”', 2]] as const) {
      assert.equal((await choose(locale, spoken, wrong)).edit, undefined, spoken);
    }
  }
  const mixed = await choose('en', '두 번째로 해 주세요', 2, 'ko-KR');
  assert.equal(mixed.edit?.command.type, 'add');
  assert.equal(mixed.edit?.evidence.quote, '두 번째로 해 주세요');
  assert.equal(spokenOptionNumber('揀第二項', 'zh-Hant'), 2);
  assert.deepEqual(doc.nodes, []);
});

test('Northpole renders the stable refusal code per request without consulting a runner', async () => {
  const absent = join(tmpdir(), 'submarine-localization-fixture-' + randomUUID());
  const registry = new NorthpoleRegistry({
    root: absent, dir: absent, delivery: absent, python: '/mock/python', paths: [], sizes: ['nano'],
    start: () => assert.fail('the test must not reach a runner'),
    samples: async () => assert.fail('the test must not synthesize speech'),
  });
  try {
    await registry.prepare();
    for (const locale of appLocales) {
      const shown = withLocale(locale, () => registry.status()).refused[0];
      assert.deepEqual([shown.code, shown.reason], ['missing', tr(locale, '전달된 모델이 없습니다.')]);
    }
  } finally {
    registry.close();
  }
  withLocale('fr', () => assert.throws(
    () => northpoleSettings({ AFLOW_NORTHPOLE_DELIVERY: 'relative-file' }),
    { message: tr('fr', '{0}에는 절대 경로가 필요합니다.', 'AFLOW_NORTHPOLE_DELIVERY') },
  ));
});

test('Luna keeps its error classification and rejects invalid settings before spawning', async () => {
  assert.equal(withLocale('ja', () => failure('unexpected status 401')).reason, 'login');
  assert.equal(withLocale('en', () => failure('usage limit')).reason, 'limit');
  const unavailable = withLocale('fr', () => failure('ECONNREFUSED'));
  assert.deepEqual([unavailable.reason, unavailable.message], ['offline', tr('fr', 'OpenCodex에 연결하지 못했습니다.')]);
  withLocale('es', () => assert.throws(
    () => checkedProfile({ ...LUNA, timeoutMs: 0 }), { message: tr('es', '모델의 응답 제한 시간이 올바르지 않습니다.') },
  ));
  const call = withLocale('fr', () => askModel(
    { ...LUNA, timeoutMs: 10 }, { instructions: '', context: '', signal: new AbortController().signal }, {},
  ));
  await assert.rejects(call, (error) => error instanceof LunaError &&
    error.reason === 'offline' && error.message === tr('fr', '모델 실행 환경을 지정하지 않아 묻지 않았습니다.'));
});

test('extra catalog has six translations, exact source spacing and no duplicates in other catalogs', () => {
  const existing = new Set(catalogs.filter((catalog) => catalog !== pack).flatMap(Object.keys));
  const signatures = (value: string) => [...value.matchAll(/\{\d+\}/gu)].map(([token]) => token).sort();
  for (const [source, translations] of Object.entries(pack)) {
    assert.equal(existing.has(source), false, source);
    assert.equal(translations.length, appLocales.length - 1, source);
    for (const translation of translations) {
      assert.ok(translation.trim().length && translation !== source, source);
      assert.deepEqual(signatures(translation), signatures(source), source);
      assert.deepEqual(translation.match(/^\s*|\s*$/gu), source.match(/^\s*|\s*$/gu), source);
    }
  }
  assert.equal(pack['전달된 모델이 없습니다.'][5], 'Aucun modèle n’a été reçu.');
  assert.equal(pack['{0} 대신 {1}이(가) 답해 버렸습니다.'][0], '{1} replied instead of {0}.');
});

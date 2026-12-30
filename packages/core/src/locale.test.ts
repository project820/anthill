import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appLocales, browserLanguage, defaultSpeechLocale, displayLanguage, isAppLocale, isSpeechLocale, speechLanguage, speechLocales } from './locale.ts';
import { catalogs, tr } from './messages.ts';

test('Language negotiation respects scripts and the order of supported languages', () => {
  assert.equal(browserLanguage(['de-DE', 'fr-CA', 'en-US']), 'fr');
  assert.equal(browserLanguage(['', 'x', 'fr??', 'it', 'pt']), 'en');
  for (const tag of ['zh', 'zh-CN', 'zh-SG', 'zh-Hans-HK', 'zh_Hans_TW']) assert.equal(displayLanguage(tag), 'zh-Hans');
  for (const tag of ['zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant-CN', 'zh-Hant']) assert.equal(displayLanguage(tag), 'zh-Hant');
  for (const tag of appLocales) {
    assert.ok(isAppLocale(tag));
    assert.equal(speechLanguage(defaultSpeechLocale(tag)), tag);
  }
  for (const tag of speechLocales) assert.ok(isSpeechLocale(tag));
  assert.equal(defaultSpeechLocale('zh-Hant', ['de-DE','zh-Hant-HK']), 'zh-HK');
  assert.equal(defaultSpeechLocale('zh-Hans', ['zh-HK']), 'zh-CN');
  assert.equal(defaultSpeechLocale('fr', ['fr-CA']), 'fr-FR');
  assert.equal(isSpeechLocale('ko'), false);
  assert.equal(isAppLocale('__proto__'), false);
});

test('Each translated phrase preserves all substitutions including duplicates and odd user data', () => {
  const keys = (text: string) => (text.match(/\{\d+\}/g) ?? []).sort();
  const seen = new Set<string>();
  for (const catalog of catalogs) for (const [source, row] of Object.entries(catalog)) {
    assert.ok(!seen.has(source), 'Repeated translation key: ' + source);
    seen.add(source);
    assert.equal(row.length, appLocales.length - 1, source);
    for (const message of row) {
      assert.ok(message.trim(), source);
      assert.deepEqual(keys(message), keys(source), source + ' → ' + message);
    }
  }
  assert.equal(tr('ko','{1}{0}', '$&{1}', '{0}'), '{0}$&{1}');
  assert.equal(tr('fr','__proto__'), '__proto__');
});

test('Stored output, handoffs and citations use the run language without modifying source values', async () => {
  const { answerText, workText, workOfOutput, gathered, carried, deckText, briefDeck, itemsOf } = await import('./index.ts');
  const source = { title: '見積書 – €15.25', url: 'https://example.com/資料' };
  const table = workOfOutput({ columns: [{ name: '商品', unit: 'kg' }], rows: [['Été 0.25']], sources: [source] }, 'table')!;
  const deck = briefDeck('簡體字', 'prompt', { kind: 'images', ratio: '4:5', engine: 'none' });
  const before = JSON.stringify({ table, deck });
  for (const locale of appLocales) {
    const heading = '## ' + tr(locale, '출처');
    const answer = answerText({ conclusion: 'Nœud 4', sources: [source] }, locale)!;
    assert.ok(answer.includes(heading));
    assert.ok(answer.includes(source.title));
    assert.ok(answer.includes(source.url));
    assert.deepEqual(itemsOf({ answer: '- Première\n- Deuxième\n' + heading + '\n- citation' }, locale).map(item => item.title), ['Première', 'Deuxième']);
    const work = workText(table, false, locale);
    assert.ok(work.includes(heading));
    assert.ok(work.includes('Été 0.25'));
    assert.deepEqual(carried({ made: table }, undefined, locale), { answer: work });
    const joined = gathered([{ item: {title:'A', text:'B'}, output: { made: table } }], '', locale);
    assert.ok(joined.answer.includes('Été 0.25'));
    if (locale !== 'ko') assert.doesNotMatch([work, joined.answer, deckText(deck, '', locale)].join(' '), /[가-힣]/);
    assert.equal(JSON.stringify({ table, deck }), before);
  }
});

test('Numbers are interpreted in the result language, never rewritten in a cell', async () => {
  const { tableNumber, numberIn, workOfOutput } = await import('./index.ts');
  const values = ['12,50', '12,50 €', '1 234,50 €', '1.234,50', '−27,00', '￥3,450', '1,234.50', '0,125'];
  assert.deepEqual(values.map(numberIn), [12.5, 12.5, 1234.5, 1234.5, -27, 3450, 1234.5, 0.125]);
  assert.equal(tableNumber('1,250','en'),1250);
  assert.equal(tableNumber('1,250','fr'),1.25);
  assert.equal(tableNumber('1.250','es'),1250);
  assert.equal(tableNumber('1.250','ja'),1.25);
  assert.equal(tableNumber('8.8%'), 8.8);
  for (const invalid of ['1,2,3', '7 7', '2026-12-30', '1.01.20', '=1+1', '−1+4', '9.00.']) {
    assert.equal(tableNumber(invalid), undefined, invalid);
  }
  for (const locale of appLocales) {
    const raw = {columns:[{name:'日付'},{name:'',unit:'€'}],rows:[['Été', '12,50 €']],chart:{kind:'bar',label:0,values:[1]}};
    const table = workOfOutput(raw,'table',locale);
    assert.ok(table?.kind === 'table');
    assert.deepEqual(table.rows,raw.rows);
    assert.deepEqual(table.chart,raw.chart);
    assert.equal(table.columns[1].name,tr(locale,'{0}열',2));
    if(locale !== 'ko')assert.doesNotMatch(table.columns[1].name,/[가-힣]/);
  }
});

test('A sources section does not consume lists in the next section', async () => {
  const { itemsOf } = await import('./index.ts');
  for (const locale of appLocales) {
    const heading = tr(locale, '출처');
    const answer = '## ' + heading + '\n- https://example.test/\n- Source 2\n\n## Tasks\n- Outline\n- Review';
    assert.deepEqual(itemsOf({answer}, locale).map(item => item.title), ['Outline', 'Review']);
    assert.deepEqual(itemsOf({answer:'## Tasks\n- Outline\n- Review\n## '+heading+'\n- Source 1\n- Source 2\n- Source 3'}, locale).map(item => item.title), ['Outline', 'Review']);
  }
});

test('A heading, list or source label inside code belongs to its item', async () => {
  const { itemsOf } = await import('./index.ts');
  for (const locale of appLocales) for (const fence of ['```', '~~~~']) {
    const code = [fence + 'python', '# Sources', '## ' + tr(locale, '출처'), '## 3. Example',
      '  print("A, B")  ', '1. value', '2. sample', fence].join('\n');
    const answer = ['## 1. Analyze', code, '## 2. Review', 'Original {0}', '## ' + tr(locale, '출처'), '1. Citation'].join('\n');
    const got = itemsOf({ answer }, locale);
    assert.deepEqual(got.map(item => item.title), ['Analyze', 'Review']);
    assert.ok(got[0].text.includes(code), locale);
    assert.equal(got[1].text, '2. Review\nOriginal {0}');
    assert.deepEqual(itemsOf({ answer: code }, locale).map(item => item.text), [code]);
  }
});

test('blank lines in fenced code survive numbered and bulleted lists', async () => {
  const { itemsOf } = await import('./index.ts');
  for (const locale of appLocales) for (const marker of [['1.', '2.'], ['-', '-']]) {
    const code = ['  ~~~python', '  note = """A', '', '  B"""', '', '  # ' + tr(locale, '출처'), '  ~~~'].join('\n');
    const answer = [marker[0] + ' Analyze', code, '', marker[1] + ' Review'].join('\n');
    assert.deepEqual(itemsOf({ answer }, locale), [
      { title: 'Analyze', text: 'Analyze\n' + code },
      { title: 'Review', text: 'Review' },
    ], locale);
  }
});

for (const locale of appLocales) test(`Numbered list fences preserve their original code (${locale})`, async () => {
  const { itemsOf } = await import('./index.ts');
  const heading = tr(locale, '출처');
  for (const fence of ['```', '~~~~']) {
    const code = [
      `    ${fence}python`, '    # Sources', `    # ${heading}`, '    def analyze():',
      '', '      print("Été, 資料")' + '  ', '   ', '      # 11. Example', `    ${fence}`,
    ].join('\n');
    const answer = ['10. Analyze', '', code, '', '11. Review', '', `## ${heading}`, '- Citation'].join('\n');
    assert.deepEqual(itemsOf({ answer }, locale), [
      { title: 'Analyze', text: 'Analyze\n' + code },
      { title: 'Review', text: 'Review' },
    ]);
  }
});

test('Fence indentation follows the current list item without merging separate lists', async () => {
  const { itemsOf } = await import('./index.ts');
  const answer = ['10. Analyze', '    Plain  continuation', '11. Review', '', 'Between lists',
    '', '    ```text', '12. Draft', '13. Edit', '14. Submit'].join('\n');
  assert.deepEqual(itemsOf({ answer }).map(item => item.title), ['Draft', 'Edit', 'Submit']);
  const unclosed = '10. Analyze\n    ```text\n    Original\n11. Review';
  assert.deepEqual(itemsOf({ answer: unclosed }).map(item => item.title), ['Analyze', 'Review']);
  assert.deepEqual(itemsOf({ answer: '10. Analyze\n    Plain  continuation\n11. Review' }), [
    { title: 'Analyze', text: 'Analyze\nPlain continuation' },
    { title: 'Review', text: 'Review' },
  ]);
});

test('표시 언어와 다른 표의 소수점과 언어를 유지하고 관례가 다른 표는 합치지 않는다', async () => {
  const { workIn, workOfOutput, workSchemas, toStrictSchema, validate, gathered, tableNumber } = await import('./index.ts');
  const raw = { locale: 'fr', title: 'Coût', about: '', blocked: '', sources: [],
    columns: [{ name: 'Article', unit: '' }, { name: 'Prix', unit: 'EUR' }],
    rows: [['A', '1,234'], ['B', '2']], chart: { kind: 'pie', label: 0, values: [1] } };
  const made = workOfOutput(raw, 'table', 'en')!;
  assert.equal(made.locale, 'fr');
  for (const code of appLocales) {
    const read = workIn({ made }, code);
    assert.ok(read?.kind === 'table');
    assert.equal(read.locale, 'fr');
    assert.equal(read.rows[0][1], '1,234');
    assert.equal(tableNumber(read.rows[0][1], read.locale), 1.234);
    assert.deepEqual(read.chart, raw.chart);
  }
  const item = (locale: string) => ({ item: { title: locale, text: 'X' }, output: { made: { ...made, locale } } });
  assert.equal(workIn(gathered([item('fr'), item('fr')], '', 'en'), 'en')?.locale, 'fr');
  assert.equal(gathered([item('fr'), item('en')], '', 'en').made, undefined);
  const {locale, ...legacy} = raw;
  assert.deepEqual(validate(workSchemas.table, legacy), []);
  assert.equal(workOfOutput(legacy, 'table', 'ko')?.locale, undefined);
  assert.equal(workOfOutput({ ...legacy, locale: 'unknown' }, 'table', 'en')?.locale, undefined);
  assert.ok(validate(workSchemas.table, { ...raw, locale: 'unknown' }).length);
  assert.ok((toStrictSchema(workSchemas.table).required as string[]).includes('locale'));
});

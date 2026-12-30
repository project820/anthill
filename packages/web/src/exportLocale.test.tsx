/** @jsxRuntime automatic */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { appLocales, templateDoc, templates, tr, type CardDeck, type FileRef, type FilesWork, type PageWork, type RunDetail, type SlidesWork, type TableWork } from '@aflow/core';
import messages from '../../core/src/locales/export.ts';
import type { Api } from './api.ts';
import { chartSvg } from './chartArt.ts';
import { DeckStrip } from './Deck.tsx';
import { FileFields, fileNode } from './files.tsx';
import { setAppLocale } from './i18n.ts';
import { pptxParts, xlsxParts } from './office.ts';
import { RunProgress } from './RunProgress.tsx';
import { ResultCard } from './ResultCard.tsx';
import { WorkPeek, WorkView, savingsOf } from './WorkView.tsx';

const mockApi = {
  picture: () => assert.fail('Static results do not request images'),
  file: () => assert.fail('Static attachments do not request files'),
  pdf: () => assert.fail('Static results do not print documents'),
} as unknown as Api;
const when = '2026-12-30T01:15:12.000Z';
const doc = templateDoc(templates[0], { id: 'f_export' });
const node = { ...doc.nodes[0], kind: 'draft' as const, title: '原題 {0} · 원문' };
const run: RunDetail['run'] = {
  id: 'r_export', flow_id: doc.flow.id, flow_rev: doc.flow.rev, status: 'completed', inputs: {},
  created_by: 'me', created_at: when, updated_at: when, locale: 'zh-Hant',
};
const raw = '原文 그대로 · 35,50 €';
const result: RunDetail = {
  run, snapshot: { ...doc, nodes: [node], edges: [] }, approvals: [], events: [],
  steps: [{ run_id: run.id, node_id: node.id, visit: 1, status: 'done', attempt: 1,
    lease_until: null, claimed_by: null, input: {}, output: { answer: raw }, outcome: null, error: null, updated_at: when }],
};

test('결과물 언어팩은 각 문구의 6개 번역과 치환자를 갖는다', () => {
  const placeholders = (text: string) => (text.match(/\{\d+\}/g) ?? []).sort();
  for (const [source, translations] of Object.entries(messages)) {
    assert.equal(translations.length, appLocales.length - 1, source);
    for (const translated of translations) {
      assert.ok(translated.trim() && translated !== source, source);
      assert.deepEqual(placeholders(translated), placeholders(source), source);
    }
  }
  for (const locale of appLocales) {
    const translated = tr(locale, '{0} 크게 보기', '原題 {1} $&');
    assert.match(translated, /原題 \{1\} \$&/);
    if (locale !== 'ko') assert.doesNotMatch(translated, /크게 보기/);
  }
});

test('결과 카드의 UI 언어를 바꿔도 저장된 실행 언어와 원문을 유지한다', () => {
  const getStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } });
  function markup(detail: RunDetail) {
    return renderToStaticMarkup(<ResultCard api={mockApi} detail={detail} id={node.id} go={() => {}} close={() => {}} />);
  }
  try {
    for (const locale of appLocales) {
      setAppLocale(locale);
      const html = markup(result);
      assert.ok(html.includes(tr(locale, '보는 모양')));
      assert.ok(html.includes(tr(locale, '이미지 저장')));
      assert.match(html, /<h2 id="result-title">原題 \{0\} · 원문<\/h2>/);
      assert.match(html, /lang=&quot;zh-Hant&quot;/);
      assert.ok(html.includes(raw));
    }
    assert.match(markup({ ...result, run: { ...run, locale: undefined } }), /lang=&quot;ko&quot;/);
    const report = (locale: unknown) => markup({ ...result, run: { ...run, locale: 'en' },
      steps: [{ ...result.steps[0], output: { answer: 'Informe de abril', locale } }] });
    assert.match(report('es'), /lang=&quot;es&quot;/);
    assert.match(report('unknown'), /lang=&quot;en&quot;/);
    const spanish = { ...result, run: { ...run, locale: 'en' as const }, steps: [{ ...result.steps[0], output: { answer: 'Informe de abril', locale: 'es' } }] };
    const progress = renderToStaticMarkup(<RunProgress detail={spanish} ask={()=>null} api={mockApi}/>);
    assert.equal((progress.match(/class="run-words" lang="es"/g) ?? []).length, 2);
  } finally {
    if (getStorage) Object.defineProperty(globalThis, 'localStorage', getStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
    setAppLocale('ko');
  }
});

test('표와 카드 및 첨부 파일은 화면 문구만 번역하고 원문과 단위를 표시한다', () => {
  const table: TableWork = { kind: 'table', title: '原題', about: '', columns: [{ name: '測定', unit: 'EUR' }],
    rows: [[raw]], sources: [], chart: { kind: 'line', label: 0, values: [0] } };
  const card: CardDeck = { kind: 'cards', ratio: '4:5', accent: '#2f6bff', style: '', items: [
    { title: '原題 {1}', kicker: '標識', body: raw, source: '출처 原文', scene: '' },
  ] };
  const readingNote = '47쪽 가운데 12쪽까지 읽습니다. 글자가 없는 PDF라 앞 4쪽을 그림으로 봅니다.';
  const reference: FileRef = { id: 'a'.repeat(64), name: '原本 {0}.csv', size: 17, reads: 'text', type: 'text/csv', note: readingNote };
  const withFile = { ...node, files: [reference] };
  try {
    for (const locale of appLocales) {
      setAppLocale(locale);
      const peek = renderToStaticMarkup(<WorkPeek work={table} open={() => {}} locale="ja" />);
      const details = renderToStaticMarkup(<WorkView work={table} at={0} go={() => {}} leave={() => {}} locale="ja" />);
      for (const html of [peek, details]) {
        assert.ok(html.includes('lang="ja"'));
        assert.ok(html.includes('測定 (EUR)') && html.includes(raw));
      }
      assert.ok(details.includes(tr(locale, '차트')));
      assert.equal(savingsOf(table, '原題', 0, mockApi.pdf).at(-1)?.label, tr(locale, '엑셀 저장'));
      const deck = renderToStaticMarkup(<DeckStrip api={mockApi} run={run.id} deck={card} locale="zh-Hans" />);
      assert.match(deck, /lang="zh-Hans"/);
      assert.match(deck, /PingFang SC/);
      const override = renderToStaticMarkup(<DeckStrip api={mockApi} run={run.id} deck={{ ...card, locale: 'es' }} locale="zh-Hans" />);
      assert.match(override, /lang="es"/);
      assert.ok(deck.includes(tr(locale, '{0}번 {1} · {2}', 1, tr(locale, '카드'), card.items[0].title)));
      assert.ok(deck.includes(raw));
      const fields = renderToStaticMarkup(<FileFields doc={doc} node={withFile} api={mockApi} edit={() => false} />);
      assert.ok(fields.includes(reference.name));
      assert.ok(fields.includes(tr(locale, '{0}쪽 가운데 {1}쪽까지 읽습니다.', 47, 12)));
      assert.ok(fields.includes(tr(locale, '글자가 없는 PDF라 앞 {0}쪽을 그림으로 봅니다.', 4)));
      assert.equal(reference.note, readingNote);
      assert.ok(fields.includes(tr(locale, '파일 붙이기')));
      assert.ok(fields.includes(tr(locale, '{0} 빼기', reference.name)));
      assert.equal(fileNode([reference]).title, '原本 {0}');
    }
  } finally { setAppLocale('ko'); }
});

const frenchTable = {
  kind: 'table', locale: 'fr', title: 'Montants', about: '',
  columns: [{ name: 'Poste', unit: '' }, { name: 'Valeur', unit: '' }],
  rows: [['Premier', '1,234'], ['Second', '2']], sources: [],
  chart: { kind: 'pie', label: 0, values: [1] },
} satisfies TableWork;

test('프랑스어 표의 원형 차트는 실행 언어가 영어여도 1,234를 소수로 읽는다', () => {
  setAppLocale('en');
  try {
    const legacy = { ...frenchTable, locale: undefined };
    assert.match(chartSvg(legacy, 'en'), /99\.8%/);

    const svg = chartSvg(frenchTable, 'en');
    assert.ok(svg.includes('38,2\u00a0%'), svg);
    assert.match(svg, /lang="fr"/);
  } finally { setAppLocale('ko'); }
});

test('프랑스어 표의 엑셀은 1,234를 원문 텍스트로 보존한다', () => {
  const worksheet = 'xl/worksheets/sheet1.xml';
  const legacyTable = { ...frenchTable, locale: undefined };
  const legacy = xlsxParts(legacyTable, 'en');
  assert.match(legacy.find(p => p.name === worksheet)!.text, /<v>1234<\/v>/);

  const parts = xlsxParts(frenchTable, 'en');
  const sheet = parts.find(p => p.name === worksheet)!.text;
  assert.doesNotMatch(sheet, /<v>1234<\/v>/);
  assert.match(sheet, /<c r="B2" t="inlineStr"[^>]*><is><t[^>]*>1,234<\/t>/);
  assert.match(sheet, /<c r="B3"[^>]*><v>2<\/v>/);
  assert.match(parts.find(p => p.name === 'docProps/core.xml')!.text, /<dc:language>fr<\/dc:language>/);
});

test('결과 카드와 미리보기는 프랑스어 표를 표시하고 메뉴는 영어를 유지한다', () => {
  const getStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } });
  setAppLocale('en');
  try {
    const detail = { ...result, run: { ...run, locale: 'en' as const }, steps: [
      { ...result.steps[0], output: { answer: raw, made: frenchTable } },
    ] };
    const html = renderToStaticMarkup(<ResultCard api={mockApi} detail={detail} id={node.id} go={() => {}} close={() => {}} />);
    assert.match(html, /class="work-grid" lang="fr"/);
    for (const label of ['차트', '엑셀 저장']) assert.ok(html.includes(tr('en', label)));
    const peek = renderToStaticMarkup(<WorkPeek work={frenchTable} open={() => {}} locale="en" />);
    assert.match(peek, /<table lang="fr">/);
    assert.match(peek, />1,234<\/td>/);
  } finally {
    if (getStorage) Object.defineProperty(globalThis, 'localStorage', getStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
    setAppLocale('ko');
  }
});

test('프랑스어 발표 자료를 영어 실행에서 저장해도 PPTX의 문서 언어는 프랑스어다', () => {
  const slides = {
    kind: 'slides', locale: 'fr', title: 'Bilan', about: '', accent: '#5b8def', sources: [],
    slides: [{ title: 'Résumé', points: [], big: '1,234', columns: [], rows: [], note: '' }],
  } satisfies SlidesWork;
  const parts = pptxParts(slides, 'en');
  assert.match(parts.find(p => p.name === 'ppt/slides/slide1.xml')!.text, /lang="fr-FR"/);
});

test('파일 결과를 저장할 때 XLSX에는 표기 언어를 적용하고 스크립트의 바이트를 보존한다', async t => {
  const original = 'printf "%s\\n" "État — 原文"\n';
  const files = { kind: 'files', locale: 'fr', title: 'Fichiers', about: '', files: [
    { path: 'montants.xlsx', text: 'Poste,Valeur\nPremier,"1,234"\nSecond,2' },
    { path: 'original.sh', text: original },
  ] } satisfies FilesWork;
  const saves = new Map<string, Blob>();
  let blob: Blob;
  t.mock.method(URL, 'createObjectURL', (file: Blob) => { blob = file; return 'blob:test'; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const before = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement: () => ({ download: '', click() { saves.set(this.download, blob); }, remove() {} }),
    body: { append() {} },
  } });
  try {
    await savingsOf(files, 'Fichiers', 0, mockApi.pdf, 'en')[1].run();
    await savingsOf(files, 'Fichiers', 1, mockApi.pdf, 'en')[1].run();
    const zip = await saves.get('montants.xlsx')!.text();
    assert.match(zip, /<dc:language>fr<\/dc:language>/);
    assert.match(zip, /<c r="B2" t="inlineStr"[^>]*><is><t[^>]*>1,234<\/t>/);
    assert.deepEqual(await saves.get('original.sh')!.bytes(), new TextEncoder().encode(original));

    const script = '<script>const montant = "1,234";</script>';
    const page = { kind: 'page', locale: 'fr', title: 'Page', about: '', html: '<html><body>'+script+'</body></html>' } satisfies PageWork;
    await savingsOf(page, 'Page', 0, mockApi.pdf, 'en')[0].run();
    const html = await saves.get('Page.html')!.text();
    assert.match(html, /<html lang="fr">/);
    assert.ok(html.includes(script));
  } finally {
    if (before) Object.defineProperty(globalThis, 'document', before);
    else Reflect.deleteProperty(globalThis, 'document');
  }
});

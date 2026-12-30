import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tableNumber } from './answer.ts';
import { checkedMakes } from './cards.ts';
import { carried, gathered, itemsOf, numberIn, safePath, workIn, workOfOutput, workText, type FilesWork, type TableWork } from './works.ts';

const table = { title: '숙소', about: '세 곳입니다.', columns: [{ name: '이름', unit: '' }, { name: '값', unit: '원' }], rows: [['가', '1,200', '남는 칸'], ['나', '확인하지 못함'], [], ['다|라', '900']], chart: { kind: 'bar', label: 0, values: [1, 7, 0] }, sources: [{ title: '곳', url: 'https://a.b/c' }, { title: '나쁜 곳', url: 'javascript:alert(1)' }] };

test('결과는 정해진 모양으로만 받고, 글로도 남긴다', () => {
  const work = workOfOutput(table, 'table') as TableWork;
  assert.deepEqual(work.rows, [['가', '1,200'], ['나', '확인하지 못함'], ['다|라', '900']]);
  assert.deepEqual([work.chart, work.sources.length], [{ kind: 'bar', label: 0, values: [1] }, 1]);
  assert.match(workText(work), /\| 이름 \| 값 \(원\) \|[\s\S]*\| 다\\\|라 \| 900 \|/);
  // 다시 읽을 때도 같은 모양으로 확인하고, 모르는 종류는 없는 것으로 둔다.
  assert.deepEqual(workIn({ answer: '', made: work }), work);
  assert.equal(workIn({ answer: '글', made: { kind: 'hologram', data: 1 } }), undefined);
  assert.equal(workOfOutput({ ...table, rows: [] }, 'table'), undefined);
  assert.equal(workOfOutput({ title: '', about: '', html: '설명만 있습니다' }, 'page'), undefined);
});

test('파일은 폴더 밖을 가리키지 못하고 이름이 겹치지 않는다', () => {
  assert.deepEqual(['../../etc/passwd', '/a//b.txt', 'C:\\x\\y.py', '..', 'src/./main.ts'].map(safePath), ['etc/passwd', 'a/b.txt', 'C/x/y.py', '', 'src/main.ts']);
  const work = workOfOutput({ title: '', about: '', files: [{ path: 'a.py', text: 'x=1' }, { path: 'A.py', text: 'x=2' }, { path: '', text: '셋' }, { path: 'b', text: '' }] }, 'files') as FilesWork;
  assert.deepEqual(work.files.map((file) => file.path), ['a.py', 'A-2.py', 'file-3.txt']);
});

test('다음 단계에는 줄이지 않은 전체를 넘기고, 잘랐으면 그렇다고 적는다', () => {
  const rows = Array.from({ length: 50 }, (_, i) => ['줄' + i, String(i)]), work = workOfOutput({ ...table, rows }, 'table')!;
  assert.match(workText(work), /전체 50줄 가운데 30줄/);
  assert.match((carried({ answer: '짧은 글', made: work }) as { answer: string }).answer, /줄49/);
  assert.match((carried({ answer: '', made: work }, 100) as { answer: string }).answer, /앞부분 100자만/);
  assert.deepEqual(carried({ answer: '그대로' }), { answer: '그대로' });
});

test('앞 단계의 결과에서 목록을 읽는다', () => {
  const titles = (answer: string) => itemsOf({ answer }).map((item) => item.title);
  assert.deepEqual(titles('고른 회사입니다.\n\n| 회사 | 매출 |\n| --- | --- |\n| 가 | 1 |\n| 나 | 2 |\n\n- 덧붙임\n- 또 하나'), ['가', '나']);
  assert.deepEqual(titles('1. 첫째: 설명\n2. 둘째\n   이어지는 말\n\n## 출처\n\n- [a](https://a)\n- [b](https://b)\n- [c](https://c)'), ['첫째', '둘째']);
  assert.deepEqual(titles('## 1. 소금빵\n\n글\n\n## 2. 식빵\n\n- 가\n- 나\n- 다'), ['소금빵', '식빵']);
  assert.deepEqual([titles('강릉, 속초, 부산'), titles('강릉\n속초'), titles('')], [['강릉', '속초', '부산'], ['강릉', '속초'], []]);
  assert.equal(itemsOf({ answer: '', made: workOfOutput(table, 'table') })[0].text, '이름: 가\n값 (원): 1,200');
});

test('나눠 한 결과를 모으고, 하지 못한 항목은 이름을 남긴다', () => {
  const item = (title: string) => ({ title, text: title });
  const text = gathered([{ item: item('가'), output: { answer: '## 안\n\n글' } }, { item: item('나'), error: '시간 초과' }]).answer;
  assert.match(text, /2개 가운데 1개는 하지 못했습니다: 나 \(시간 초과\)[\s\S]*## 가[\s\S]*### 안/);
  const rows = ['가', '나'].map((name) => ({ item: item(name), output: { answer: '', made: workOfOutput({ ...table, rows: [[name, '1']] }, 'table') } }));
  assert.deepEqual((workIn(gathered(rows)) as TableWork).rows.map(([name]) => name), ['가', '나']);
  const pages = ['가', '나'].map((name) => ({ item: item(name), output: { answer: '', made: workOfOutput({ title: '', about: '', html: '<p>' + name + '</p>' }, 'page') } }));
  assert.deepEqual((workIn(gathered(pages)) as FilesWork).files.map((file) => file.path), ['가.html', '나.html']);
});

test('모을 때 줄인 것은 말하고, 모양이 다른 표도 전체를 남긴다', () => {
  const item = { title: '가', text: '가' }, rows = (name: string, count: number) => ({ item, output: { answer: '짧음', made: workOfOutput({ ...table, columns: [{ name, unit: '' }], rows: Array.from({ length: count }, (_, i) => [name + i]) }, 'table') } });
  assert.match(gathered([rows('x', 700), rows('x', 700)]).answer, /줄 1400개 가운데 1000개만/);
  const apart = gathered([rows('x', 40), rows('y', 2)]);
  assert.equal(apart.made, undefined);
  assert.match(apart.answer, /x39/);
});

test('만들 것은 종류에 맞는 설정만 남기고, 숫자는 숫자로만 읽는다', () => {
  assert.deepEqual([checkedMakes({ kind: 'slides', style: ' 남색 ', ratio: '1:1' }), checkedMakes({ kind: 'images' }), checkedMakes({ kind: 'poem' })], [{ kind: 'slides', style: '남색' }, undefined, undefined]);
  assert.deepEqual(['1,200', '-3.5', '3억 원', '2026-12-22', '가'].map(numberIn), [1200, -3.5, 3e8, undefined, undefined]);
});

const priced = (locale?: 'fr' | 'en') => ({ made: { kind: 'table', ...(locale && { locale }),
  columns: [{ name: 'Name', unit: '' }, { name: 'Price', unit: '' }], rows: [['A', '1,234'], ['B', '2']] } });
const named = (title: string) => ({ title, text: title });

test('carried and itemsOf keep the locale of ambiguous table cells', () => {
  for (const [locale, expected] of [['fr', 1.234], ['en', 1234]] as const) {
    const forwarded = carried(priced(locale), undefined, 'ja') as { answer: string; locale?: typeof locale };
    assert.match(forwarded.answer, /\| A \| 1,234 \|/);
    assert.equal(forwarded.locale, locale);
    const expectedRow = { title: 'A', text: 'Name: A\nPrice: 1,234', locale };
    assert.deepEqual(itemsOf(priced(locale), 'ja')[0], expectedRow);
    assert.deepEqual(itemsOf(forwarded, 'ja')[0], expectedRow);
    assert.equal(tableNumber('1,234', itemsOf(forwarded, 'ja')[0].locale), expected);
  }
  assert.deepEqual(carried(priced(), undefined, 'en'), { answer: '| Name | Price |\n| --- | --- |\n| A | 1,234 |\n| B | 2 |' });
  assert.deepEqual(itemsOf(priced(), 'en')[0], { title: 'A', text: 'Name: A\nPrice: 1,234' });
});

test('mixed table locales remain distinguishable after gathering and forwarding', () => {
  const result = gathered([
    { item: named('First'), output: priced('fr') },
    { item: named('Second'), output: priced('en') },
    { item: named('Legacy'), output: priced() },
  ], '', 'en');
  assert.equal(result.made, undefined);
  const numbers = itemsOf(result).map(({ title, locale, text }) => {
    const value = text.match(/\| A \| (.+?) \|/)![1];
    return [title, locale, tableNumber(value, locale)];
  });
  assert.deepEqual(numbers, [
    ['First', 'fr', 1.234], ['Second', 'en', 1234], ['Legacy', 'en', 1234],
  ]);
  const forwarded = carried(result) as { answer: string };
  assert.match(forwarded.answer, /## First \[locale: fr\][\s\S]*## Second \[locale: en\][\s\S]*## Legacy \[locale: en\]/);
});

test('top-level answer locales survive list extraction and gathering', () => {
  const response = { answer: '1. Éditer\n2. Relire', locale: 'fr' };
  assert.deepEqual(carried(response), response);
  assert.deepEqual(itemsOf(response, 'en'), [
    { title: 'Éditer', text: 'Éditer', locale: 'fr' }, { title: 'Relire', text: 'Relire', locale: 'fr' },
  ]);
  const result = gathered([{ item: named('Texte'), output: response }, { item: named('Other'), output: { answer: 'Review', locale: 'en' } }]);
  assert.deepEqual(itemsOf(result).map(({ locale }) => locale), ['fr', 'en']);
  assert.equal(gathered([{ item: named('Texte'), output: response }], '', 'en').locale, 'fr');
});

test('mixed file and text results preserve file bytes and fenced code', () => {
  const python = 'text = """\r\n# heading\r\n```\r\n"""\r\n  ';
  const fenced = '~~~python\n# heading\n~~~', answer = '# Notes\n\n' + fenced;
  const result = gathered([
    { item: named('Script'), output: { made: { kind: 'files', files: [{ path: 'script.py', text: python }] } } },
    { item: named('Text'), output: { answer } },
  ]);
  assert.deepEqual(result.parts?.map(({ text }) => text), ['===== script.py =====\n' + python, answer]);
  assert.ok(result.answer.includes(python));
  assert.ok(result.answer.includes('## Notes\n\n' + fenced));
});

test('file items preserve trailing TSV fields and line endings', () => {
  const text = 'A\t1,234\t\r\n';
  const output = { made: { kind: 'files', locale: 'fr', files: [{ path: 'prices.tsv', text }] } };
  assert.deepEqual(itemsOf(output, 'en'), [{ title: 'prices.tsv', text: 'prices.tsv\n' + text, locale: 'fr' }]);
});

test('파일 전체가 하나의 코드 펜스로 싸였을 때만 바깥 펜스를 벗긴다', () => {
  const read = (path: string, text: string) => (workOfOutput({ files: [{ path, text }] }, 'files') as FilesWork).files[0].text;
  for (const end of ['\n', '\r\n']) {
    const markdown = ['```python', 'print("\\n\\n")', '```', '', '# Notes', '', '```sh', 'echo done', '```'].join(end);
    assert.equal(read('README.md', markdown), markdown);
    const python = ['# heading', 'print("\\n\\n")  ', ''].join(end);
    assert.equal(read('script.py', '```python' + end + python + end + '```' + end), python);
    const tsv = 'A\t1,234\t' + end;
    assert.equal(read('prices.tsv', tsv), tsv);
  }
});

test('Markdown 파일에 이미 있는 길거나 물결표로 된 펜스를 보존한다', () => {
  for (const fence of ['~~~~', '````']) {
    const text = [fence + 'sh', 'printf "%s\\n\\n\\t"  ', fence, ''].join('\n');
    const work = workOfOutput({ files: [{ path: 'README.md', text }] }, 'files') as FilesWork;
    assert.equal(work.files[0].text, text);
  }
});

test('첫 줄에서 시작한 목록 코드를 다음 단계에도 그대로 넘긴다', () => {
  const code = '   printf "%s\\n\\n\\t"  ';
  const answer = ['1. ~~~sh', code, '    ~~~', '2. Done'].join('\r\n');
  const items = itemsOf({ answer });
  assert.equal(items.length, 2);
  assert.equal(items[0].text, ['~~~sh', code, '    ~~~'].join('\r\n'));
  assert.equal(items[1].text, 'Done');
});

test('코드 본문의 번호 줄은 전달할 별도 목록 항목이 되지 않는다', () => {
  const code = ['~~~sh', 'cat <<EOF', '1. literal text', 'EOF', '~~~'].join('\r\n');
  const items = itemsOf({ answer: '1.\r\n' + code + '\r\n2. Done' });
  assert.deepEqual(items, [{ title: '~~~sh', text: code }, { title: 'Done', text: 'Done' }]);
});

test('a partial French result uses French for the app-generated failure notice in an English run', () => {
  const result = gathered([
    { item: named('First'), output: priced('fr') },
    { item: named('Second'), error: 'Original error text' },
  ], '', 'en');
  const work = workIn(result);
  assert.equal(work?.locale, 'fr');
  assert.equal(work?.about, 'Éléments créés séparément puis regroupés : 1. Échecs : 1 sur 2. Détails : Second (Original error text)');
});

test('gathering translates structured errors and preserves opaque error text', () => {
  const key = '단계의 제한 시간이 지났습니다.';
  const opaque = key + ' {0}\t\r\n' + 'x'.repeat(90);
  const result = gathered([
    { item: named('First'), output: priced('fr') },
    { item: named('Second'), error: 'The step timed out.', errorText: { source: key } },
    { item: named('Original {0}'), error: opaque },
  ], '', 'en');
  assert.ok(result.answer.includes('Second (Le délai de l’étape est dépassé.)'));
  assert.ok(result.answer.includes('Original {0} (' + opaque + ')'));
});

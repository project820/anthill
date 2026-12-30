import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { normalizePath, resolveConfig } from 'vite';
import { appLocales, tr, type AppLocale, type Dictionary } from '@aflow/core';

// Run without the workspace test preload, just as the browser starts without a dictionary.
const setup = `
  import assert from 'node:assert/strict';
  import { tr } from '../core/src/messages.ts';
  const values = new Map([['anthill.language', 'ko']]);
  const win = new EventTarget();
  const root = { lang: '' };
  Object.defineProperty(globalThis, 'navigator', { value: { languages: ['ko-KR'] } });
  Object.assign(globalThis, {
    window: win, document: { documentElement: root },
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    },
  });
  const requests = [];
  const changeElsewhere = value => {
    values.set('anthill.language', value);
    win.dispatchEvent(Object.assign(new Event('storage'), { key: 'anthill.language' }));
  };
  const load = locale => {
    const { promise, resolve, reject } = Promise.withResolvers();
    requests.push({ locale, resolve, reject });
    return promise;
  };
`;
function check(scenario: string) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', setup + scenario],
    { encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test('첫 한국어 화면에는 사전을 요청하지 않고 등록 후에만 번역한다', () => check(`
  const app = await import('./src/i18n.ts');
  await app.startLanguage(load);
  assert.deepEqual(requests, []);
  assert.equal(tr('en', '파일 {0}개', 2), '파일 2개');
  const english = app.setAppLocale('en');
  assert.equal(app.languageHeaders()['x-anthill-locale'], 'ko');
  assert.equal(values.get('anthill.language'), 'ko');
  requests[0].resolve({ '파일 {0}개': '{0} files' });
  await english;
  assert.equal(tr('en', '파일 {0}개', 2), '2 files');
  assert.equal(app.getAppLocale(), 'en');
  assert.equal(values.get('anthill.language'), 'en');
`));

test('늦게 끝난 앱 언어 선택은 다른 탭의 새 선택과 즉시 바꾼 한국어를 덮지 않는다', () => check(`
  const app = await import('./src/i18n.ts');
  await app.startLanguage(load);
  const english = app.setAppLocale('en');
  changeElsewhere('ja');
  assert.deepEqual(requests.map(({ locale }) => locale), ['en', 'ja']);
  requests[1].resolve({});
  await Promise.resolve();
  requests[0].resolve({});
  assert.equal(await english, undefined);
  assert.equal(app.getAppLocale(), 'ja');
  assert.equal(root.lang, 'ja');
  assert.equal(values.get('anthill.language'), 'ja');
  const spanish = app.setAppLocale('es');
  app.setAppLocale('ko');
  assert.equal(app.getAppLocale(), 'ko');
  requests[2].resolve({});
  await spanish;
  assert.equal(app.getAppLocale(), 'ko');
`));

test('초기 사전 실패는 한국어로 열고, 변경 실패는 현재 언어를 유지하며 다시 요청한다', () => check(`
  values.set('anthill.language', 'en');
  const app = await import('./src/i18n.ts');
  let rendered = false;
  const first = app.startLanguage(load).then(() => { rendered = true; });
  await Promise.resolve();
  assert.equal(rendered, false);
  requests[0].reject(new Error('offline'));
  await first;
  assert.equal(app.getAppLocale(), 'ko');
  const retry = app.setAppLocale('en');
  requests[1].resolve({});
  await retry;
  const french = app.setAppLocale('fr');
  requests[2].reject(new Error('offline'));
  assert.equal(await french, false);
  assert.equal(app.getAppLocale(), 'en');
  const frenchRetry = app.setAppLocale('fr');
  assert.equal(requests[3].locale, 'fr');
  requests[3].reject(new Error('offline'));
  assert.equal(await frenchRetry, false);
  assert.equal(root.lang, 'en');
  assert.equal(values.get('anthill.language'), 'en');
  assert.equal(app.languageHeaders()['x-anthill-locale'], 'en');
`));

test('첫 사전보다 최근 탭 선택이 먼저 끝나면 해당 언어로 첫 화면을 연다', () => check(`
  values.set('anthill.language', 'fr');
  const app = await import('./src/i18n.ts');
  const first = app.startLanguage(load).then(() => app.ui('앱 언어'));
  changeElsewhere('es');
  requests[1].resolve({ '앱 언어': 'Idioma de la aplicación' });
  assert.equal(await first, 'Idioma de la aplicación');
  requests[0].resolve({});
  await Promise.resolve();
  assert.equal(app.getAppLocale(), 'es');
`));

test('웹의 저장 이력, 기본 이름, 선택지와 이름 없는 항목 판별 문구를 사전 없이 등록한다', async () => {
  const { plugins } = await resolveConfig({ configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)) }, 'build');
  const plugin = plugins.find(plugin => plugin.name === 'anthill-dictionaries');
  assert.equal(typeof plugin?.transform, 'function');
  const messages = new URL('../../core/src/messages.ts', import.meta.url);
  const source = readFileSync(messages, 'utf8');
  const transform = plugin!.transform;
  if (typeof transform !== 'function') throw new Error('Missing dictionary transform');
  const compiled = await Reflect.apply(transform, {}, [source, normalizePath(fileURLToPath(messages))]);
  assert.equal(typeof compiled, 'string');
  const aliases = new Map<AppLocale, Dictionary>();
  new Function('registerMessages', compiled.slice(source.length))((locale: AppLocale, dictionary: Dictionary, complete: boolean) => {
    assert.equal(complete, false);
    aliases.set(locale, dictionary);
  });
  // realtime, PickList, BasisEditor, submarineSide, and submarineContext all scan the written variants.
  const required = [
    '주제', '새 보드', '새 노드', '새 모듈', '새 그룹', '첫 항목', '담당 노드', '보기 {0}', '이름 없는 그룹', '이름 없는 항목',
    '이름 변경 · {0} → {1}', '종류 변경 · {0} → {1}', '선 이름 · {0}: {1}', '메모', '생각',
    ...['연결', '사이에 추가', '뒤에 추가', '앞에 추가', '메모 추가', '생각 추가', '지우기',
      '연결 변경', '선 끊기', '본문 쓰기', '본문 비우기', '본문 고치기', '선 이름 지우기', '연결점 변경',
      '선 설명 고치기', '선 설명 지우기', '되돌리기', '다시 적용'].map(label => label + ' · {0}'),
    // Written into a result in the language of that result.
    '제목 없음', '출처', 'Anthill에서 만듦', '표', '시트', '시트 {0}', '제목', '주소', '제목만', '글', '선',
    '차트', '그릴 숫자가 없습니다.', '숫자가 없는 한 줄은 뺐습니다', '숫자가 없는 {0}줄은 뺐습니다', '앞의 {0}줄만 그렸습니다',
    '카드 {0}장을 만들었습니다.', '이미지 {0}장을 만들었습니다.', '영상 {0}개를 만들었습니다.', '출처: {0}', '{0}열', '{0}번째',
    '전체 {0}줄 가운데 {1}줄입니다. 나머지는 표에서 볼 수 있습니다.', '추천', '추천하는 까닭', '좋은 점: {0}', '아쉬운 점: {0}', '말할 내용: {0}',
    '아래는 만든 HTML 파일의 전체입니다.', '브라우저에서 움직이는 화면을 만들었습니다.', '파일 {0}개를 만들었습니다.',
    '전체 {0}자 가운데 앞부분 {1}자만 전달했습니다.', '{0} {1}개 가운데 {2}개만 담았습니다.', '줄', '슬라이드', '파일',
    '{0}개 가운데 {1}개는 하지 못했습니다: {2}', '항목 {0}개를 하나씩 만들어 모았습니다.',
    // Said in the language of the voice.
    '저장해',
  ];
  assert.equal(aliases.has('ko'), false);
  for (const locale of appLocales.slice(1)) {
    for (const source of required) {
      const translated = tr(locale, source);
      assert.notEqual(translated, source, locale + ': ' + source);
      assert.equal(aliases.get(locale)?.[source], translated, locale + ': ' + source);
    }
  }
});

test('사전을 받지 못한 첫 방문도 고른 언어를 저장해, 다음에는 그 언어로 연다', () => check(`
  values.clear();
  Object.defineProperty(globalThis, 'navigator', { value: { languages: ['es-MX'] } });
  const app = await import('./src/i18n.ts');
  const first = app.startLanguage(load);
  assert.equal(requests[0].locale, 'es');
  requests[0].reject(new Error('offline'));
  await first;
  assert.equal(app.getAppLocale(), 'ko');
  assert.equal(values.get('anthill.language'), 'es');
  // The welcome flag set by this visit does not turn the next one Korean.
  values.set('anthill.welcome', '1');
  assert.equal(app.readLanguage(globalThis.localStorage, ['es-MX']).locale, 'es');
`));

test('앱 언어의 사전만 있어도 다른 언어로 만든 결과물은 그 언어로 쓴다', () => check(`
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { normalizePath, resolveConfig } = await import('vite');
  const core = await import('../core/src/messages.ts');
  const { plugins } = await resolveConfig({ configFile: 'vite.config.ts' }, 'build');
  const messages = fileURLToPath(import.meta.resolve('../core/src/messages.ts'));
  const source = readFileSync(messages, 'utf8');
  const compiled = await plugins.find(plugin => plugin.name === 'anthill-dictionaries').transform(source, normalizePath(messages));
  new Function('registerMessages', compiled.slice(source.length))(core.registerMessages);
  const app = await import('./src/i18n.ts');
  await app.startLanguage(load);
  assert.equal(app.getAppLocale(), 'ko');
  assert.equal(core.hasMessages('en'), false);
  const { partsOf, sheetOf } = await import('./src/rich.ts');
  const { xlsxParts } = await import('./src/office.ts');
  const { deckText } = await import('@aflow/core');
  const text = '# Weekly report\\n\\nBody.\\n\\n## Sources\\n\\n- [A](https://a.example)\\n';
  assert.equal(partsOf(text, 'en').sources.length, 1);
  const made = [
    JSON.stringify(sheetOf('Board', 'Weekly report', text, 'page', 'December 30, 2026', 'en')),
    ...xlsxParts({ kind: 'table', title: '', columns: [{ name: 'a', unit: '' }], rows: [['1']], sources: [{ title: 'A', url: 'https://a.example' }], locale: 'en' }, 'ko').map(({ text }) => text ?? ''),
    deckText({ kind: 'cards', items: [{ title: 't', body: 'b', source: 's' }], locale: 'en' }),
  ];
  assert.match(made[0], /Made with Anthill|Created (with|in) Anthill/);
  for (const text of made) assert.doesNotMatch(text, /[가-힣]/);
`));

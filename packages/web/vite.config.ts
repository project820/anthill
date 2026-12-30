import { defineConfig, normalizePath, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { appLocales } from '../core/src/locale.ts';
import { catalogs } from '../core/src/register-messages.ts';
import type { Messages } from '../core/src/messages.ts';

function dictionaries(): Plugin {
  const id = 'virtual:anthill-dictionaries';
  const messagesFile = normalizePath(fileURLToPath(new URL('../core/src/messages.ts', import.meta.url)));
  const locales = appLocales.slice(1);
  const rows = Object.assign({}, ...catalogs) as Messages;
  // These phrases identify labels in already stored data, regardless of the display language.
  const titleSources = ['주제', '새 보드', '새 노드', '새 모듈', '새 그룹', '첫 항목', '담당 노드',
    '보기 {0}', '이름 없는 그룹', '이름 없는 항목'];
  const receiptSources = [
    '이름 변경 · {0} → {1}', '종류 변경 · {0} → {1}', '선 이름 · {0}: {1}', '메모', '생각',
    ...['연결', '사이에 추가', '뒤에 추가', '앞에 추가', '메모 추가', '생각 추가', '지우기',
      '연결 변경', '선 끊기', '본문 쓰기', '본문 비우기', '본문 고치기', '선 이름 지우기', '연결점 변경',
      '선 설명 고치기', '선 설명 지우기', '되돌리기', '다시 적용'].map(label => label + ' · {0}'),
  ];
  // A result is written in its own language, and what is said by voice in the spoken one. Neither has to be that of the app.
  const resultSources = [
    '제목 없음', '출처', 'Anthill에서 만듦', '표', '시트', '시트 {0}', '제목', '주소', '제목만', '글', '선',
    '차트', '그릴 숫자가 없습니다.', '숫자가 없는 한 줄은 뺐습니다', '숫자가 없는 {0}줄은 뺐습니다', '앞의 {0}줄만 그렸습니다',
    '카드 {0}장을 만들었습니다.', '이미지 {0}장을 만들었습니다.', '영상 {0}개를 만들었습니다.', '출처: {0}', '{0}열', '{0}번째',
    '전체 {0}줄 가운데 {1}줄입니다. 나머지는 표에서 볼 수 있습니다.', '추천', '추천하는 까닭', '좋은 점: {0}', '아쉬운 점: {0}', '말할 내용: {0}',
    '아래는 만든 HTML 파일의 전체입니다.', '브라우저에서 움직이는 화면을 만들었습니다.', '파일 {0}개를 만들었습니다.',
    '전체 {0}자 가운데 앞부분 {1}자만 전달했습니다.', '{0} {1}개 가운데 {2}개만 담았습니다.', '줄', '슬라이드', '파일',
    '{0}개 가운데 {1}개는 하지 못했습니다: {2}', '항목 {0}개를 하나씩 만들어 모았습니다.', '저장해',
  ];
  const aliases = Object.fromEntries(locales.map((locale, column) => [locale, Object.fromEntries(
    [...titleSources, ...receiptSources, ...resultSources].filter(source => Object.hasOwn(rows, source)).map(source => [source, rows[source][column]])
  )]));
  const modules = new Map(locales.map((locale, column) => [locale, 'export default ' +
    JSON.stringify(Object.fromEntries(Object.entries(rows).map(([source, row]) => [source, row[column]]))) + ';']));
  let development: boolean;
  let base: string;
  return {
    name: 'anthill-dictionaries',
    configResolved(config) { development = config.command === 'serve'; base = config.base; },
    resolveId(source) {
      if (source === id || source.startsWith(id + '/')) return '\0' + source;
    },
    transform(code, resolved) {
      if (resolved !== messagesFile) return;
      // The consumers include top-level lookups. Initialize in the module they depend on.
      const registrations = locales.map(locale =>
        'registerMessages(' + JSON.stringify(locale) + ', ' + JSON.stringify(aliases[locale]) + ', false);');
      return code + '\n' + registrations.join('\n');
    },
    load(resolved) {
      if (resolved !== '\0' + id) {
        for (const [locale, source] of modules) if (resolved === '\0' + id + '/' + locale) return source;
        return;
      }
      const urls = locales.map(locale => {
        if (development) return JSON.stringify(locale) + ': ' + JSON.stringify(base + '@id/__x00__' + id + '/' + locale);
        const ref = this.emitFile({ type: 'asset', name: 'dictionary-' + locale + '.js', source: modules.get(locale)! });
        return JSON.stringify(locale) + ': import.meta.ROLLUP_FILE_URL_' + ref;
      });
      return `const urls = {${urls.join(',')}};
        const attempts = new Map();
        export async function loadDictionary(locale) {
          const url = new URL(urls[locale], import.meta.url);
          const attempt = attempts.get(locale) ?? 0;
          // A browser can remember a failed module fetch for this document.
          if (attempt) url.searchParams.set('retry', String(attempt));
          try { return (await import(/* @vite-ignore */ url.href)).default; }
          catch (error) { attempts.set(locale, attempt + 1); throw error; }
        }`;
    },
  };
}

// Shown at the foot of the sidebar.
process.env.VITE_ANTHILL_VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;

export default defineConfig({
  plugins: [dictionaries(), react()],
  // The app, and the page that introduces it.
  build: { rollupOptions: { input: ['index.html', 'intro.html'] } },
  server: {
    port: 5173,
    proxy: {
      // The server reads where a window is from the Host.
      '/api': { target: 'http://127.0.0.1:4848', changeOrigin: false },
      '/ws': { target: 'ws://127.0.0.1:4848', ws: true },
    },
  },
});

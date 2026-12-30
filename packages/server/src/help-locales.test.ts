import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { abilities, abilityWords, appLocales, languageNames, shortcuts, tr } from '@aflow/core';
import { askHelp, helpPrompt, manualOf, readManual } from './helper.ts';

const readme = fileURLToPath(new URL('../../../README.md', import.meta.url));
const translatedLocales = appLocales.slice(1);
/** English is the front page of the repository. */
const guide = (locale: string) => locale === 'en' ? readme : fileURLToPath(new URL('../../../docs/i18n/' + locale + '.md', import.meta.url));
const headings = (markdown: string) => [...markdown.matchAll(/^#{2,3} (.+)$/gm)].map(match => match[1]);

test('각 언어의 사용 설명만 선택하고 제목 번역이나 개발 절과 섞지 않는다', () => {
  const original = readManual(readme);
  const sections = headings(original);
  assert.ok(sections.includes('자동화') && sections.includes('알림 받기'));
  for (const locale of translatedLocales) {
    const full = readFileSync(guide(locale), 'utf8');
    const manual = readManual(readme, locale);
    const byKey = new Map([...full.matchAll(/^#{2,3} (.+)\r?\n<!-- section: (.+) -->\r?\n([^]*?)(?=^#{1,3} |$(?![^]))/gm)].map(([, label, key, content]) => [key, { label, content }]));
    assert.notEqual(manual, original, locale);
    assert.deepEqual(new Set(headings(manual)), new Set(sections.map(key => byKey.get(key)?.label ?? key)), locale);
    for (const key of sections) {
      const section = byKey.get(key);
      if (section) {
        const sample = section.content.trim();
        assert.ok(sample && manual.includes(sample), locale + ': ' + key);
      } else {
        const source = original.split(/^(?=#{2,3} )/m).find(part => headings(part)[0] === key)?.trim();
        assert.ok(source && manual.includes(source), locale + ' fallback: ' + key);
      }
    }
    for (const [key, section] of byKey) {
      if (!sections.includes(key)) assert.ok(!headings(manual).includes(section.label), locale + ': ' + key);
    }
    assert.doesNotMatch(manual, /<!-- section:/);
  }
});

test('공백 또는 누락된 번역 파일은 원문으로 돌아가며 코드 블록 안의 주석은 무시한다', t => {
  const dir = mkdtempSync(join(tmpdir(), 'anthill-help-locales-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const base = join(dir, 'README.md'), docs = join(dir, 'docs', 'i18n'), jp = join(docs, 'ja.md');
  mkdirSync(docs, { recursive: true });
  writeFileSync(join(docs, 'ko.md'), '# Anthill\n## 자동화\n원문\n## 개발\n보내지 않는 글');
  assert.equal(readManual(base, 'ja'), '## 자동화\n원문');
  writeFileSync(jp, '  \n');
  assert.equal(readManual(base, 'ja'), '## 자동화\n원문');
  const manual = '## 設定ガイド\n<!-- section: 자동화 -->\n本体';
  writeFileSync(jp, '## 開発\n<!-- section: 개발 -->\n```md\n## 偽の見出し\n<!-- section: 자동화 -->\nThis stays out.\n```\n' + manual);
  assert.equal(readManual(base, 'ja'), '## 設定ガイド\n本体');
  assert.equal(manualOf('## Unmarked\nPrivate\n### Heading\n<!-- section: 알림 받기 -->\nExpected', 'en'), '### Heading\nExpected');
});

test('도움말의 알림 메뉴와 단축키는 7개 표기에서 화면의 이름을 그대로 쓴다', async () => {
  const alert = abilities.find(a => a.title === '휴대폰과 Mac으로 알림 받기')!;
  const source = ['자동화', '알림', '이 기기에서 알림 받기'];
  const who = { agent: 'claude', model: 'sonnet' } as const;
  for (const locale of appLocales) {
    const words = abilityWords(alert, locale);
    for (const label of source) assert.ok(words.says.includes(tr(locale, label)), locale + ': ' + label);
    const question = '같은 원문 {0}', before = [{ question: '질문', answer: '기존 답변' }];
    const manual = readManual(readme, locale);
    const prompt = helpPrompt(question, before, manual, locale);
    for (const [title, rows] of shortcuts) {
      assert.ok(prompt.includes(tr(locale, title)), locale + ': ' + title);
      for (const [label, keys] of rows) assert.ok(prompt.includes(tr(locale, label) + ' ' + tr(locale, keys)), locale + ': ' + label);
    }
    assert.ok(prompt.includes(words.says) && prompt.includes(manual));
    const output = await askHelp(async (_request, sent) => {
      assert.equal(sent, prompt);
      return { output: { answer: tr(locale, alert.title), can: 'yes', related: [abilities.indexOf(alert)] } };
    }, who, question, before, manual, undefined, locale);
    assert.deepEqual(output.related, [alert.title]);
    assert.equal(output.answer, tr(locale, alert.title));
  }
});

test('모든 안내서는 원래 절 식별자와 설치 명령, 실제 화면의 언어 및 알림 메뉴를 쓴다', () => {
  const source = readFileSync(guide('ko'), 'utf8');
  const { length } = headings(source);
  const commands = (body: string) => [...body.matchAll(/^```(?:sh|bash|zsh)?\n([^]*?)^```/gm)]
    .flatMap(match => match[1].split('\n'))
    .map(line => line.replace(/#.*$/, '').replace(/<[^>]+>/g, '<arg>').trim()).filter(Boolean);
  for (const locale of appLocales) {
    const manual = readManual(readme, locale);
    const file = readFileSync(guide(locale), 'utf8');
    if (locale !== 'ko') {
      const markers = [...file.matchAll(/^#{2,3} .+\r?\n<!-- section: (.+) -->$/gm)].map(match => match[1]);
      assert.equal(markers.length, length, locale);
      assert.deepEqual(markers.sort(), headings(source).sort(), locale);
    }
    // Every guide opens with a way to each of the others.
    for (const other of appLocales) if (other !== locale) {
      const link = locale === 'en' ? 'docs/i18n/' + other + '.md' : other === 'en' ? '../../README.md' : other + '.md';
      const image = (locale === 'en' ? 'docs' : '..') + '/images/languages/' + other + '.svg';
      assert.ok(file.split('\n## ')[0].includes('[![' + languageNames[other] + '](' + image + ')](' + link + ')'), locale + ' → ' + other);
    }
    assert.deepEqual(commands(file), commands(source), locale);
    for (const key of ['설정', '화면과 언어', '앱 언어', '음성 입력', '앱 언어와 동일', '설치 안내', '예약 해제', '자동화', '결과물 언어', '시작 대기', '멈추는 중', '멈춤', '연결 점검', '확정하기', '승인', '거절', '이 기기에서 알림 받기'])
      assert.ok(manual.includes(tr(locale, key)), locale + ': ' + key);
    for (const code of ['ko-KR', 'en-US', 'ja-JP', 'zh-CN', 'zh-TW', 'zh-HK', 'es-ES', 'fr-FR', 'AFLOW_LOCALE'])
      assert.ok(file.includes(code), locale + ': ' + code);
  }
});

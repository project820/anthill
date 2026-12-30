import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { appLocales, tr } from '@aflow/core';
import filesMessages from '../../core/src/locales/files.ts';
import { authorModelError } from './author-language.ts';
import { discoverProjects } from './catalog.ts';
import { commandHash, displayCommandError, goneFolder, inspectCommand, resolveExecutable } from './commands.ts';
import { FileStore } from './files.ts';
import { EngineOff, grokPaint } from './images.ts';
import { withLocale } from './language.ts';
import { checkSelection, modelFlags, toldWhy, unavailable } from './models.ts';
import { displayProcessError, runProcess } from './process.ts';
import { readProjectRules } from './project-rules.ts';
import { Shelf } from './shelf.ts';
import { Store } from './store.ts';

async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'anthill-file-locales-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('The files pack has six translations for every source and preserves all placeholders', () => {
  const parts = (text: string) => [...text.matchAll(/\{\d+\}/g)].map(([part]) => part).sort();
  for (const [source, messages] of Object.entries(filesMessages)) {
    assert.equal(messages.length, appLocales.length - 1, source);
    for (const translated of messages) {
      assert.ok(translated.trim());
      assert.notEqual(translated, source);
      assert.deepEqual(parts(translated), parts(source), source);
    }
  }
});

test('Readers of a shared digest see their own language while the cached digest and file bytes stay intact', async t => {
  const root = await fixture(t);
  const store = new FileStore(root);
  const filename = '제목 {1}.txt';
  const original = '원문 {0}\nline 2';
  const input = async function* () { yield Buffer.from(original); };
  const ref = await withLocale('es', () => store.take(input(), filename));
  const digestPath = join(root, ref.id + '-txt', 'digest.json');
  const digest = JSON.parse(await readFile(digestPath, 'utf8'));
  const notices = '30쪽 가운데 12쪽까지 읽습니다. 글자가 없는 PDF라 앞 8쪽을 그림으로 봅니다. 안에 든 파일 2개는 너무 크거나 열 수 없어 빼고 읽습니다. 안에 든 글이 많아 앞부분만 읽습니다.';
  const saved = JSON.stringify({ ...digest, note: notices });
  await writeFile(digestPath, saved);

  const result = await Promise.all(appLocales.map(locale => withLocale(locale, () => store.read(ref.id, filename))));
  const formats = [
    ['{0}쪽 가운데 {1}쪽까지 읽습니다.', 30, 12],
    ['글자가 없는 PDF라 앞 {0}쪽을 그림으로 봅니다.', 8],
    ['안에 든 파일 {0}개는 너무 크거나 열 수 없어 빼고 읽습니다.', 2],
    ['안에 든 글이 많아 앞부분만 읽습니다.'],
  ] as const;
  for (const [index, locale] of appLocales.entries()) {
    const read = result[index];
    const render = ([source, ...values]: typeof formats[number]) => {
      if (locale === 'ko' || !source.startsWith('안에 든')) return tr(locale, source, ...values);
      const format = filesMessages[source][index - 1];
      return format.replace(/\{(\d+)\}/g, (key, at) => values[Number(at)] === undefined ? key : String(values[Number(at)]));
    };
    assert.equal(read.note, formats.map(render).join(' '));
    assert.equal(read.text, original);
    assert.deepEqual(read.pictures, []);
  }
  assert.equal(ref.name, filename);
  assert.equal((await withLocale('fr', () => store.take(input(), filename))).note, notices);
  assert.equal(await readFile(store.path(ref.id), 'utf8'), original);
  assert.equal(await readFile(digestPath, 'utf8'), saved);
});

test('Command identity, raw model control errors, and process results retain their semantics', async t => {
  const root = await fixture(t);
  const executable = join(root, 'fixture {0}');
  await writeFile(executable, 'fixture executable bytes', { mode: 0o700 });
  const args = { cwd: root, argv: [executable, '원문{0}'] };
  const baseline = inspectCommand(args);
  const badModel = '-원문{0}';
  const badEffort = '원문{1}';
  const unavailableError = unavailable('codex', 'rate limit reached')!;
  const cancel = await runProcess([executable], { cwd: root, timeoutMs: 1, signal: AbortSignal.abort() });
  assert.deepEqual(cancel, { code: null, started: false, stdout: '', stderr: '', error: '실행이 취소되었습니다.' });

  for (const locale of appLocales) withLocale(locale, () => {
    const before = inspectCommand(args);
    assert.deepEqual(before, baseline);
    assert.equal(commandHash(before), commandHash(baseline));
    const missingFolder = goneFolder('/경로/{1}');
    assert.equal(missingFolder, '이 보드에 연결한 폴더를 찾을 수 없습니다: /경로/{1}');
    assert.equal(displayCommandError(missingFolder), tr(locale, '이 보드에 연결한 폴더를 찾을 수 없습니다: {0}', '/경로/{1}'));
    assert.throws(() => resolveExecutable('anthill-fixture-missing-{0}', root), (error: Error) => {
      assert.equal(error.message, '작업 실행 파일을 찾을 수 없습니다. (anthill-fixture-missing-{0})');
      assert.equal(displayCommandError(error.message), tr(locale, '작업 실행 파일을 찾을 수 없습니다. ({0})', 'anthill-fixture-missing-{0}'));
      return true;
    });
    const modelMessage = checkSelection({ model: badModel })!;
    assert.equal(modelMessage, tr(locale, '모델 이름이 올바르지 않습니다: {0}', badModel));
    if (locale !== 'ko') assert.ok(!modelMessage.startsWith('모델 이름이 올바르지 않습니다:'));
    assert.equal(checkSelection({ effort: badEffort }), tr(locale, '추론 강도가 올바르지 않습니다: {0}', badEffort));
    assert.equal(checkSelection({ model: 'gpt-6-luna', effort: 'low' }), null);
    assert.throws(() => modelFlags('codex', { model: 'external/model' }, undefined), (error: Error) => toldWhy(error.message) === error.message);
    assert.equal(toldWhy(unavailableError), unavailableError);
    assert.equal(authorModelError(unavailableError), tr(locale, '{0} 사용 한도에 닿았습니다. 잠시 뒤에 다시 시도하거나 다른 모델을 고르세요.', 'Codex'));
    assert.equal(displayProcessError(cancel.error!), tr(locale, '실행이 취소되었습니다.'));
    assert.equal(displayProcessError('프로세스가 SIGTERM 신호로 종료되었습니다.'), tr(locale, '프로세스가 {0} 신호로 종료되었습니다.', 'SIGTERM'));
    assert.equal(displayProcessError('fixture stderr {0}'), 'fixture stderr {0}');
  });
});

test('The image adapter translates its own message and preserves a CLI response', async t => {
  const root = await fixture(t);
  const raw = 'fixture diagnostic {0}와 실제 원문';
  const expected = '이 Mac에서 Grok을 찾지 못했습니다. 도움말의 연결 점검에서 설치 방법을 볼 수 있습니다.';
  const executable = join(root, 'grok-fixture');
  await writeFile(executable, '#!' + process.execPath + '\nconsole.log(JSON.stringify({text: ' + JSON.stringify(raw) + '}));\n', { mode: 0o700 });
  for (const locale of appLocales) await withLocale(locale, async () => {
    const message = locale === 'ko' ? expected : filesMessages[expected][appLocales.indexOf(locale) - 1];
    await assert.rejects(grokPaint(join(root, 'missing'))('fixture', '1:1', { timeoutMs: 5000 }), (error: Error) => error instanceof EngineOff && error.message === message);
    await assert.rejects(grokPaint(executable)('fixture', '1:1', { timeoutMs: 5000 }), { message: raw });
  });
});

test('Project warnings are localized while document rules and identifiers retain their originals', async t => {
  const home = await fixture(t);
  const project = join(home, '원문 프로젝트');
  await mkdir(project);
  await mkdir(join(home, '.codex'));
  await writeFile(join(home, '.codex', '.codex-global-state.json'), 'malformed fixture');
  await writeFile(join(home, '.claude.json'), JSON.stringify({ projects: { [project]: {} } }));
  await writeFile(join(project, 'AGENTS.md'), '# 검증\n- 항상 `npm test`를 실행한다.\n');

  const baseline = await readProjectRules(project, home, 'codex', 'relative');
  for (const locale of appLocales) await withLocale(locale, async () => {
    const { candidates, warnings } = await discoverProjects(home);
    assert.deepEqual(warnings, [tr(locale, 'Codex 구버전 프로젝트 목록을 읽지 못했습니다.')]);
    assert.deepEqual(candidates.map(({ path, name }) => [path, name]), [[project, '원문 프로젝트']]);
    const rules = await readProjectRules(project, home, 'codex', 'relative');
    assert.ok(rules.notes.includes(tr(locale, '{0}의 절대 경로를 확인할 수 없어 기본 위치를 읽습니다.', 'CODEX_HOME')));
    assert.ok(rules.notes.some(note => note.includes('PROJECT.md')));
    assert.deepEqual(rules.sources, baseline.sources);
    assert.deepEqual(rules.rules, baseline.rules);
    assert.equal(rules.rules[0].key, 'command:npm test');
  });
});

test('The board limit interpolates per request and fixed API errors keep their HTTP keys', t => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const shelf = new Shelf(store, () => {});
  for (const locale of appLocales) withLocale(locale, () => {
    assert.throws(() => shelf.command({ action: 'move', flow_ids: Array(1001).fill('fixture') }), {
      status: 400, message: tr(locale, '함께 옮길 보드는 {0}개까지 고를 수 있습니다.', 1000),
    });
    assert.throws(() => shelf.command({ action: 'create', name: 'line\nbreak' }), {
      status: 400, message: '프로젝트 이름은 한 줄, 80자까지 쓸 수 있습니다.',
    });
    assert.deepEqual(shelf.read().boards, {});
  });
});

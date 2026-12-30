import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../../../bin/aflow-machine', import.meta.url));
const env = { PATH: '/usr/bin:/bin', HOME: '/nonexistent' };

test('Mac 연결 도움말은 7개 표기에서 1.7.0의 --new 옵션을 안내한다', () => {
  const cases = [
    ['ko', '사용법은'], ['en', 'Usage:'], ['ja', '使い方:'], ['zh-Hans', '用法：'],
    ['zh-Hant', '用法：'], ['es', 'Uso:'], ['fr', 'Utilisation :'],
  ];
  for (const [AFLOW_LOCALE, prefix] of cases) {
    const result = spawnSync('/bin/zsh', [cli, '--help'], { encoding: 'utf8', env: { ...env, AFLOW_LOCALE } });
    assert.equal(result.status, 1, AFLOW_LOCALE);
    assert.ok(result.stderr.startsWith(prefix), result.stderr);
    for (const literal of ['aflow-machine join', '[--new]', 'aflow-machine status', 'aflow-machine leave']) {
      assert.ok(result.stderr.includes(literal), result.stderr);
    }
    assert.doesNotMatch(result.stderr, /--new-key/);
  }
});

test('Mac 설치 및 연결 오류는 지시문만 번역하고 예시 경로와 식별자는 유지한다', () => {
  // Load display functions only, without running join or touching macOS services.
  const display = readFileSync(cli, 'utf8').split('\nDEST=')[0];
  const shown = execFileSync('/bin/zsh', ['-c', display + `
    NODE="$1"
    print -r -- "$(aflow_cli_message '먼저 이 폴더에서 npm install을 실행해 주세요. {0}' "$2")"
    print -r -- "$(machine_notice '서버에 연결하지 못했습니다. 주소를 확인하고 다시 실행해 주세요.')"
    print -r -- "$(machine_notice "$3")"
    print -r -- "$(machine_notice "$4")"
  `, cli, process.execPath, '/dossier de test/%s',
  '2026-12-30T00:00:00.000Z 서버가 연결을 거절했습니다. 이 연결은 다른 Mac이나 다른 자료 폴더에서 이미 쓰고 있습니다. bin/aflow-machine join <서버 주소> --new를 실행해 주세요.',
  '이 Anthill의 주인만 Mac을 연결할 수 있습니다. 이 Mac은 Tailscale에 fixture@example.invalid 계정으로 로그인되어 있습니다.',
  ], { encoding: 'utf8', env: { ...env, AFLOW_LOCALE: 'fr' } });

  assert.match(shown, /Exécutez d’abord npm install[^\n]*\/dossier de test\/%s/);
  assert.match(shown, /Impossible de se connecter au serveur/);
  assert.match(shown, /2026-12-30T00:00:00\.000Z Le serveur a refusé la connexion\.[^\n]*bin\/aflow-machine join <adresse du serveur> --new/);
  assert.match(shown, /Tailscale avec le compte fixture@example\.invalid/);
  assert.doesNotMatch(shown, /[가-힣]/);
});

test('서버 로그와 수동 CLI는 같은 규칙으로 연결 안내를 표시한다', async () => {
  const { appLocales } = await import('@aflow/core');
  const { machineLogText } = await import('../../../bin/aflow-cli-i18n.ts');
  const stamp = '2026-12-30T00:00:00.000Z ';
  const path = '/fixture/My Folder/%s/{0}';
  for (const locale of appLocales) {
    const config = '연결 설정이 올바르지 않습니다. bin/aflow-machine join <서버 주소>를 다시 실행해 주세요. (' + path + ')';
    const account = '서버가 연결을 거절했습니다. 이 Anthill의 주인만 Mac을 연결할 수 있습니다. 이 Mac은 Tailscale에 fixture@example.invalid 계정으로 로그인되어 있습니다.';
    for (const [source, literal] of [[config, path], [account, 'fixture@example.invalid']]) {
      const value = machineLogText(locale, stamp + source);
      assert.ok(value.startsWith(stamp) && value.includes(literal));
      if (locale === 'ko') assert.equal(value, stamp + source);
      else assert.doesNotMatch(value, /[가-힣]/);
    }
    assert.equal(machineLogText(locale, '서버가 연결을 거절했습니다. 개인 메모 {0}').endsWith('개인 메모 {0}'), true);
  }
});

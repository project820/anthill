import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = new URL('../../../', import.meta.url);
const messages = fileURLToPath(new URL('scripts/aflow-install-messages.sh', root));

test('설치 안내는 두 셸에서 언어와 중국어 표기를 고르고 명령, 경로, 환경변수를 보존한다', () => {
  const cases = [
    ['ko_KR.UTF-8','ko'], ['en_US.UTF-8','en'], ['ja_JP.UTF-8','ja'],
    ['zh_CN.UTF-8','zh-Hans'], ['zh_HK.UTF-8','zh-Hant'], ['es_ES.UTF-8','es'], ['fr_FR.UTF-8','fr'],
    ['zh-Hans-TW','zh-Hans'], ['zh-Hant-CN','zh-Hant'], ['de_DE.UTF-8','en'], ['C','en'],
  ];
  for (const [raw, expected] of cases) {
    for (const shell of ['/bin/bash','/bin/zsh']) {
      const out = execFileSync(shell, ['-c', '. "$1"; aflow_install_locale; printf "\\n"; aflow_install_message node; aflow_install_message build; aflow_install_message destination \'/sample/%s/space here\'', 'fixture', messages],
        { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', LANG: raw } });
      assert.ok(out.startsWith(expected+'\n'), raw + ': ' + shell);
      for (const literal of ['Node 22.13','nodejs.org','AFLOW_NODE','npm run build','/sample/%s/space here']) assert.ok(out.includes(literal), raw + ': ' + literal);
      if (expected!=='ko') assert.doesNotMatch(out, /[가-힣]/u);
    }
  }
  const selected=execFileSync('/bin/bash',['-c','. "$1"; aflow_install_locale','fixture',messages],{
    encoding:'utf8',env:{PATH:'/usr/bin:/bin',LANG:'ko_KR.UTF-8',LC_ALL:'C',AFLOW_LOCALE:'zh-TW'},
  });
  assert.equal(selected,'zh-Hant');
});

test('두 실행기와 배포 명령의 문법과 설치 안내 연결을 실행 없이 확인한다', () => {
  for (const [script,shell] of [['scripts/aflow-server','/bin/bash'],['scripts/aflow-mcp','/bin/bash'],['bin/aflow-deploy','/bin/zsh']]) {
    const file=fileURLToPath(new URL(script,root));
    execFileSync(shell,['-n',file]);
    const body=readFileSync(file,'utf8');
    assert.match(body,/^[ \t]*\. ".*\/scripts\/aflow-install-messages\.sh"$/m);
    for (const name of script.includes('deploy')?['source','build','destination','files','port','stop','unopened','copied','done','data','url']:['node']) {
      assert.ok(body.includes('aflow_install_message '+name),script+': '+name);
    }
  }
});

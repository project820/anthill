import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { appLocales, tr } from '@aflow/core';
import { withLocale } from './language.ts';
import { Updates } from './updates.ts';

test('업데이트 요청마다 오류 언어가 달라도 같은 준비 버전과 코드 값을 보존한다', async t => {
  const base=mkdtempSync(join(tmpdir(),'anthill-update-locales-'));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  const current='a'.repeat(40), next='b'.repeat(40);
  const app=join(base,'app'), nextApp=join(base,'update','versions',next);
  const at='2026-12-29T00:00:00+09:00';
  const origin='unused-fixture';
  for(const [folder,commit] of [[app,current],[nextApp,next]]){
    mkdirSync(folder,{recursive:true});
    writeFileSync(join(folder,'.release.json'),JSON.stringify({commit,at,origin}));
  }
  writeFileSync(join(base,'update','ready.json'),JSON.stringify({commit:next,from:current}));
  const updates=new Updates(base,app,{},async()=>{throw new Error('No commands expected');},
    async (_folder,_env,_signal,boards)=>{boards?.(base); throw new DOMException('Test timeout','TimeoutError');});
  t.after(()=>updates.close());
  t.mock.method(console,'error',()=>{});
  for(const locale of appLocales){
    assert.throws(()=>withLocale(locale,()=>updates.restart(current)),{status:409,message:tr(locale,'그사이 더 새로운 버전을 받았습니다. 다시 확인해 주세요.')});
    await assert.rejects(withLocale(locale,()=>updates.prove(next,()=>{})),
      {status:409,message:tr(locale,'새 버전이 제때 켜지지 않아 바꾸지 않았습니다. 잠시 뒤 다시 눌러 주세요. 보드는 그대로입니다.')});
    assert.deepEqual(updates.read().ready,{commit:next,at});
  }
});

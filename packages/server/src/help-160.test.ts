import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { abilities, abilityWords, appLocales, shortcuts, tr } from '@aflow/core';
import { catalogs } from '../../core/src/messages.ts';
import help160 from '../../core/src/locales/help160.ts';
import { askHelp, helpPrompt, manualOf, readManual, readTurns } from './helper.ts';

const macSections = [
  '다른 Mac에서 보드 실행하기', '서버를 다른 Mac에서 열리게 하기', 'Mac 추가하기',
  '실행할 곳 고르기', '연결이 끊기거나 꺼지면', '백업과 되살리기',
] as const;

const readme = fileURLToPath(new URL('../../../README.md', import.meta.url));
const korean = macSections.map((key,index) => `${index === 0 ? '##' : '###'} ${key}\n\nORIGINAL_SECTION_${index}`).join('\n\n');

test('1.6.0 설명서의 새 절 여섯 개는 고정 키로 선택하고 누락된 절만 한국어로 보완한다', (t) => {
  const original=readManual(readme);
  for(const key of macSections) assert.ok(original.split('\n').some(line => line === '## '+key || line === '### '+key), key);
  const folder=mkdtempSync(join(tmpdir(),'anthill-help-160-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const docs=join(folder,'docs','i18n'), source=join(folder,'README.md');
  const guide=(locale: string)=>locale==='en'?source:join(docs,locale+'.md');
  mkdirSync(docs,{recursive:true});
  writeFileSync(guide('ko'),korean+'\n\n## 개발\nDO_NOT_INCLUDE');
  for (const locale of appLocales.slice(1)) {
    const translated=macSections.map((key,index)=>`${index===0?'##':'###'} ${locale}-heading-${index}\n<!-- section: ${key} -->\n\n${locale}-body-${index}`);
    const excluded='### unrelated\n<!-- section: 개발 -->\nPRIVATE_SECTION';
    writeFileSync(guide(locale),[...translated,excluded].join('\n\n'));
    const complete=readManual(source,locale);
    for (const [index,key] of macSections.entries()) {
      assert.ok(complete.includes(locale+'-heading-'+index), key);
      assert.ok(complete.includes(locale+'-body-'+index), key);
    }
    assert.doesNotMatch(complete,/PRIVATE_SECTION|DO_NOT_INCLUDE|ORIGINAL_SECTION|<!-- section:/);
    writeFileSync(guide(locale),[...translated.slice(0,5),excluded].join('\n\n'));
    const partial=readManual(source,locale);
    assert.match(partial,/### 백업과 되살리기\n\nORIGINAL_SECTION_5/);
    assert.doesNotMatch(partial,/ORIGINAL_SECTION_[0-4]|PRIVATE_SECTION/);
  }
  assert.doesNotMatch(manualOf('## 개발\n```md\n### 백업과 되살리기\n<!-- section: 백업과 되살리기 -->\nFALSE_SECTION\n```', 'en'), /FALSE_SECTION/);
});

test('로그아웃 위치와 추가 Mac이 있어야 보이는 실행 메뉴를 모든 표기에서 안내한다', () => {
  for (const locale of appLocales) {
    const manual=readManual(readme,locale);
    const labels=['설정','계정','실행','실행할 곳','화면과 언어'].map(key=>tr(locale,key));
    assert.ok(manual.includes('AFLOW_LOGIN_URL'),locale);
    const prompt=helpPrompt('Where can I sign out?',[],manual,locale);
    assert.ok(prompt.includes(labels[0]+' → '+labels[1]),locale);
    assert.ok(prompt.includes(labels[0]+' → '+labels[4]),locale);
    const instruction=prompt.split('\n').find(line=>line.startsWith('- ')&&line.includes(labels[3]));
    assert.ok(instruction?.includes(labels[2]),locale);
    assert.match(instruction!,/추가한|another Mac|追加した|添加了|加入其他|otro Mac|autre Mac/,locale);
  }
});

test('실행 Mac 도움말에는 설정 경로와 사용 설명만 전달하고 기기 이름이나 보드 값은 추가하지 않는다', async () => {
  const ability=abilities.find(item=>item.title==='실행을 다른 Mac에 맡기기')!;
  const number=abilities.indexOf(ability);
  assert.ok(number>=0);
  for (const locale of appLocales) {
    const {title,says}=abilityWords(ability,locale);
    for (const label of ['설정','연결','실행할 Mac','Mac 추가','실행','실행할 곳']) assert.ok(says.includes(tr(locale,label)), label);
    const manual=readManual(readme,locale);
    const input={question:'Which Mac runs my board?',answer:'Check Settings.',machine:'PRIVATE_MACHINE',board:'PRIVATE_BOARD'};
    const history=readTurns([input]);
    const result=await askHelp(async (_request, prompt) => {
      assert.ok(prompt.includes(says) && prompt.includes(manual));
      assert.match(prompt,/Which Mac runs my board\?/);
      assert.doesNotMatch(prompt,/PRIVATE_MACHINE|PRIVATE_BOARD/);
      return {output:{answer:title,can:'yes',related:[number]}};
    },{agent:'claude',model:'sonnet'},'How do I change the assigned Mac?',history,manual,undefined,locale);
    assert.deepEqual(result.related,[ability.title]);
    assert.equal(result.answer,title);
  }
});

test('선 이름과 승인 조건, 자동화가 안내에 함께 나온다', () => {
  const sources=['선에 이름 적기','승인 결과로 경로 나누기','정한 때에 자동으로 실행하기','폴더 자동화가 실행되는 Mac 바꾸기'];
  assert.ok(shortcuts.some(([,rows])=>rows.some(([what,keys])=>what==='선에 이름 적기'&&keys==='선 두 번 클릭')));
  for (const locale of appLocales) {
    const byTitle=Object.fromEntries(sources.map(source=>{
      const ability=abilities.find(a=>a.title===source)!;
      assert.ok(ability,source);
      return [source,abilityWords(ability,locale).says];
    }));
    for (const key of ['속성','조건','승인하면','거절하면']) assert.ok(byTitle['승인 결과로 경로 나누기'].includes(tr(locale,key)),key);
    assert.ok(byTitle['정한 때에 자동으로 실행하기'].includes(tr(locale,'시작 대기')));
    assert.match(byTitle['선에 이름 적기'],/F2/);
  }
});

test('1.6.0 도움말 언어팩은 여섯 번역과 치환자를 갖추고 기존 팩과 키가 겹치지 않는다', () => {
  const placeholders=(text:string)=>[...text.matchAll(/\{\d+\}/g)].map(match=>match[0]).sort();
  for(const [source,variants] of Object.entries(help160)){
    assert.equal(variants.length,6,source);
    assert.ok(!catalogs.some(catalog=>catalog!==help160 && Object.hasOwn(catalog,source)),source);
    for(const value of variants){
      assert.ok(value.trim() && !/[가-힣]/u.test(value),source);
      assert.deepEqual(placeholders(value),placeholders(source),source);
    }
  }
});

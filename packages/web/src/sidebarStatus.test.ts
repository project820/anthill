import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {abilities} from '@aflow/core';
import {Answered} from './AskHelp.tsx';
import {calmDelay,statusOf} from './SidebarStatus.tsx';

test('연결 상태는 저장 중인 변경과 끊긴 동안 기다리는 변경을 구별해 말한다',()=>{
  const say=(...given:Parameters<typeof statusOf>)=>{const {id,label,about}=statusOf(...given);return [id,label,about];};
  assert.deepEqual(say({connection:'online',pending:0}),['online','온라인','모두 저장됨']);
  assert.deepEqual(say({connection:'online',pending:2}),['syncing','동기화 중','변경 2개']);
  assert.deepEqual(say({connection:'offline',pending:2}),['offline','오프라인','변경 2개 저장 대기']);
  assert.deepEqual(say({connection:'offline',pending:0}),['offline','오프라인','다시 연결하는 중']);
  assert.equal(say({connection:'connecting',pending:0})[0],'connecting');
  // 열린 보드가 없으면 목록을 읽은 결과로 말한다.
  assert.deepEqual([say(undefined,{loading:true})[0],say(undefined,{error:true})[0],say(undefined)[0]],['connecting','offline','online']);
});
test('보드를 여는 짧은 순간은 지나치고, 동기화 표시는 읽을 만큼 남는다',()=>{
  assert.ok(calmDelay('online',5000,'connecting')>=300);
  assert.ok(calmDelay('online',5000,'offline')>=600);
  assert.equal(calmDelay('online',5000,'syncing'),0);
  assert.ok(calmDelay('syncing',100,'online')>=600);
  assert.equal(calmDelay('syncing',5000,'online'),0);
  assert.equal(calmDelay('offline',10,'online'),0);
});
test('도움말의 답은 없는 기능을 밝히고 해 볼 수 있는 기능으로 이어 준다',()=>{
  const draw=abilities.find(a=>a.step==='add')!,far=abilities.find(a=>!a.step)!;
  const show=(can:'yes'|'no',related:string[])=>renderToStaticMarkup(createElement(Answered,{begin(){},turn:{question:'돼?',reply:{answer:'<b>답</b>',can,related,agent:'claude',model:'sonnet'}}}));
  assert.match(show('no',[]),/아직 없는 기능입니다.*&lt;b&gt;답&lt;\/b&gt;.*Claude Sonnet/s);
  const both=show('yes',[far.title,draw.title,'없는 이름']);
  assert.doesNotMatch(both,/아직 없는|없는 이름/);
  assert.ok(both.indexOf(far.title)<both.indexOf(draw.title));
  assert.equal(both.match(/해보기<\/button>/g)?.length,1);
});

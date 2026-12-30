/// <reference types="node" />
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {getAppLocale,setAppLocale} from './i18n.ts';
import {focusSourceCaption,indexedSource,moduleTitle,matchingModules,optionsFor} from './moduleIndex.ts';
import {requestFor} from './brainInput.ts';
import {brainRequest,defaultBrain} from '@aflow/core';

test('반복된 선택지도 각 줄의 실제 원문 좌표로 논의한다',()=>{
  const text='🌱 식물 키우기\r\n■ 물 주기\r\n- 시간대: 아침 / 오후 / 저녁\n■ 관찰\n- 기록 시간: 아침 / 오후 / 저녁';
  const modules=indexedSource(text,[]);
  assert.equal(modules.length,3);
  const a=optionsFor(text,modules[1].flat[0])!,b=optionsFor(text,modules[2].flat[0])!;
  assert.equal(a.title,'시간대');
  assert.equal(a.values[0].start,text.indexOf('아침'));
  assert.equal(b.values[0].start,text.lastIndexOf('아침'));
  assert.deepEqual(b.values.map(v=>text.slice(v.start,v.end)),['아침','오후','저녁']);
  assert.equal(matchingModules(modules,'기록시간').length,1);
  assert.equal(matchingModules(modules,'오후').length,2);
  assert.deepEqual(matchingModules(modules,'없음'),[]);
  const ask=(start:number,prior='')=>requestFor(prior,false,'root','이 부분','challenge',{structure:false,
    request:brainRequest(defaultBrain,'challenge'),focus:{turnId:'x',start,end:start+2}});
  const row=ask(3);assert.notEqual(ask(8,JSON.stringify(row)).requestId,row.requestId);
});
test('일반 문장과 주소를 잘못 선택지로 나누지 않는다',()=>{
  for(const value of ['번호: 3/4','주소: https://a.b / https://b.c','제목만 있는 항목']){
    assert.equal(optionsFor(value,{start:0,end:value.length,title:value}),undefined);
  }
});
test('큰 설명의 세부 항목 수는 구조 요약의 16개 제한과 무관하다',()=>{
 const text=Array.from({length:9},(_,i)=>'■ 모듈 '+i+'\n'+Array.from({length:12},(_,j)=>'- 설명 '+j).join('\n')).join('\n');
 const blocks=indexedSource(text,[]);
 assert.equal(blocks.flatMap(b=>b.flat).length,108);
 assert.equal(blocks.map(b=>text.slice(b.start,b.end)).join(''),text);
});

import {restoreFocus} from './moduleIndex.ts';
import type {BrainTurn} from '@aflow/core';
test('다른 대화에 다녀와도 선택한 원문 위치와 요청 대상을 함께 복원한다',()=>{
 const text='■ 설정\n- 빛: 낮 / 밤\n■ 사진\n- 시간: 낮 / 밤';
 const start=text.lastIndexOf('밤'),end=start+1;
 const original={text,id:'original',targetId:'root',status:'done',outline:{parts:[]}} as unknown as BrainTurn;
 const question={id:'q',focus:{turnId:original.id,start,end},targetId:'root'} as BrainTurn;
 assert.deepEqual(restoreFocus([original,question],question),{turnId:'original',start,end,nodeId:'root',title:'사진 › 시간 › 밤'});
 assert.equal(restoreFocus([original],{...question,targetId:'unrelated'}),undefined);
 original.outline!.undone=true;
 assert.equal(restoreFocus([original],question),undefined);
});

test('사용자가 적은 원문 제목과 자동 목차 제목을 구별한다', t=>{
 const previous=getAppLocale();
 t.after(()=>setAppLocale(previous));
 const text='🔥 머리말\r\n# 원문\r\n- 문제';
 const [generated, authored]=indexedSource(text,[]);
 const source={id:'a',text,targetId:'root',status:'done',outline:{parts:[]}} as unknown as BrainTurn;
 const [intro]=generated.flat;
 const focus={turnId:source.id,start:intro.start,end:intro.end,title:generated.title+' › '+intro.title};
 setAppLocale('en');
 assert.equal(moduleTitle(generated),'Plan overview');
 assert.equal(moduleTitle(authored),'원문');
 assert.equal(focusSourceCaption([source],focus),'Plan overview › 🔥 머리말');
 assert.equal(text.slice(focus.start,focus.end),'🔥 머리말');
 assert.deepEqual(indexedSource(text,[]),[generated,authored]);
});

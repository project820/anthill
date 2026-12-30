/// <reference types="node" />
import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {MappedPart} from '@aflow/core';
import {owningPart,sourceModules,type ModuleItem} from './brainModules.ts';

function part(title:string,quote:string):MappedPart{
  return {title,quote,parent:-1,mark:'none',comment:'',nodeId:title,edgeId:'e'+title};
}
function flatten(items:ModuleItem[]):ModuleItem[]{
  return items.flatMap(item=>[item,...flatten(item.children)]);
}

test('섹션은 헤딩부터 원문을 담고 항목은 들여쓴 줄도 따로 선택한다',()=>{
  const text='■ 설정 (10개)\n- 크기: 대 / 중 / 소\n- 각도: 위 / 아래\n■ 요청과 목록\n1. 저장\n   다시 연다.\n2. 복제';
  const modules=sourceModules(text,[]);
  assert.deepEqual(modules.map(m=>m.title),['설정 (10개)','요청과 목록']);
  assert.equal(modules.map(m=>text.slice(m.start,m.end)).join(''),text);
  const [a,b]=modules;
  assert.deepEqual(a.items.map(i=>i.title),['크기: 대 / 중 / 소','각도: 위 / 아래']);
  assert.deepEqual(b.items.map(i=>i.title),['저장','복제']);
  assert.equal(b.items[0].children[0].title,'다시 연다.');
  assert.deepEqual(flatten(b.items).map(i=>text.slice(i.start,i.end)),['1. 저장','   다시 연다.','2. 복제']);
});

test('머리말과 빈 줄, CRLF, 한글 검색어와 중복 문구의 UTF16 위치를 유지한다',()=>{
  const text='\r\n🌿 머리말\r\n\r\n# 정원\r\n* 씨앗\r\n\t+ 물 주기\r\n\r\n## 다른 곳 ##\r\n- 씨앗\r\n# 끝\r\n';
  const modules=sourceModules(text,[]);
  assert.equal(modules.map(m=>text.slice(m.start,m.end)).join(''),text);
  assert.deepEqual(modules.slice(1).map(m=>m.title),['정원','다른 곳','끝']);
  const items=modules.flatMap(m=>flatten(m.items));
  assert.deepEqual(items.map(i=>i.title),['🌿 머리말','씨앗','물 주기','씨앗']);
  assert.deepEqual(items.filter(i=>i.title.includes('씨앗')).map(i=>i.start),[text.indexOf('*'),text.indexOf('-')]);
  assert.equal(modules[1].items[0].children.length,1);
  assert.deepEqual(sourceModules(' \n\t',[]),[]);
});

test('제목이 없으면 인용 순서와 관계없이 원문 순으로 묶고 빠진 줄도 남긴다',()=>{
  const text='노트를 펼친다.\n첫 줄을 쓴다.\n요약 밖 문장\n표지를 접는다.';
  const a=part('쓰기','노트를 펼친다.\n첫 줄을 쓴다.\n'),b=part('마무리','표지를 접는다.');
  const modules=sourceModules(text,[b,a]);
  assert.equal(modules[0].title,'쓰기');
  assert.equal(modules.at(-1)?.title,'마무리');
  assert.equal(modules[0].items.length,2);
  const items=modules.flatMap(m=>flatten(m.items));
  assert.deepEqual(items.map(i=>text.slice(i.start,i.end)),text.split('\n'));
  assert.deepEqual(items.map(i=>owningPart(text,[a,b],i.start,i.end)),[a,a,undefined,b]);
});

test('중복, 겹친 인용, 분리된 파트와 잘못된 범위는 연결하지 않는다',()=>{
  const text='- 연필\n- 연필\n- 색종이 한 장';
  const p=part('종이','색종이 한 장');
  const parts=[part('필기구','연필'),p];
  for(const start of [0,5])assert.equal(owningPart(text,parts,start,start+4),undefined);
  assert.equal(owningPart(text,parts,10,text.length),p);
  assert.equal(owningPart(text,[...parts,part('수량','한 장')],10,text.length),undefined);
  assert.equal(owningPart(text,[{...p,detached:true}],10,text.length),undefined);
  for(const [start,end] of [[-1,3],[10,10],[0,text.length+1],[10.5,15],[4,5]])
    assert.equal(owningPart(text,parts,start,end),undefined);
});

test('긴 서술은 문장 단위로 나누고 소수점과 기호를 보존한다',()=>{
  const line='🌙 조명은 1.5시간만 켠다. '.repeat(12)+'마지막에는 끈다!';
  const [module]=sourceModules(line,[]);
  assert.equal(module.items.length,13);
  assert.equal(module.items.map(i=>line.slice(i.start,i.end)).join(''),line);
  assert.equal(module.items[0].title,'🌙 조명은 1.5시간만 켠다.');
  assert.equal(module.items.at(-1)?.end,line.length);
});

test('붙여 쓴 번호 목록과 소수점을 구별하고 여러 깊이의 항목을 유지한다',()=>{
  const text='■ 연습\n1.준비\n  (1)도구\n    ①가위\n  (2)재료\n2)시작\n1.5시간 뒤 마친다.';
  const [module]=sourceModules(text,[]);
  assert.deepEqual(module.items.map(i=>i.title),['준비','시작','1.5시간 뒤 마친다.']);
  assert.deepEqual(module.items[0].children.map(i=>i.title),['도구','재료']);
  assert.equal(module.items[0].children[0].children[0].title,'가위');
  assert.deepEqual(flatten(module.items).map(i=>text.slice(i.start,i.end)),text.split('\n').slice(1));
});

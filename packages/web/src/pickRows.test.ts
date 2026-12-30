import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MOST_OPTIONS,type PickControl} from '@aflow/core';
import {newRow,openEnd,readRows,rowsOf} from './pickRows.ts';

const control=(names:string[],picked:number[],more:Partial<PickControl>={}):PickControl=>({kind:'pick',options:names.map(name=>({name})),picked,...more});
test('마지막 줄에 적으면 빈 줄이 하나 더 생기고, 빈 줄은 보기가 되지 않는다',()=>{
  const c=control(['가','나'],[1]),rows=rowsOf(c);
  assert.deepEqual(rows.map(r=>r.line),['가','나','']);
  const more=openEnd(rows.map((r,i)=>i===2?{...r,line:'다'}:r));
  assert.deepEqual(more.map(r=>r.line),['가','나','다','']);
  assert.deepEqual(readRows(c,more,c.options)!.options,[{name:'가'},{name:'나'},{name:'다'}]);
  assert.equal(openEnd(Array.from({length:MOST_OPTIONS},()=>newRow('x'))).length,MOST_OPTIONS);
});
test('이름을 고치거나 앞줄을 지워도 고른 것은 그대로 고른 채다',()=>{
  const c=control(['가','나','다'],[1,2],{many:true}),rows=rowsOf(c);
  const next=readRows(c,rows.slice(1).map((r,i)=>i?r:{...r,line:'나비: 노란 나비'}),c.options)!;
  assert.deepEqual(next.options,[{name:'나비',text:'노란 나비'},{name:'다'}]);
  assert.deepEqual(next.picked,[0,1]);
});
test('줄바꿈이 든 문장은 손대지 않으면 그대로 남는다',()=>{
  const c:PickControl={kind:'pick',options:[{name:'가',text:'첫 줄\n둘째 줄'},{name:'나'}],picked:[0]},rows=rowsOf(c);
  assert.equal(readRows(c,rows.map((r,i)=>i===1?{...r,line:'너'}:r),c.options)!.options[0].text,'첫 줄\n둘째 줄');
});
test('적는 사이 다른 사람이 더한 보기도 남고, 모두 지우면 저장하지 않는다',()=>{
  const c=control(['가'],[0]),rows=rowsOf(c).map((r,i)=>i?r:{...r,line:'각'}),later=control(['가','새것'],[1]);
  const read=readRows(later,rows,c.options)!;
  assert.deepEqual(read.options.map(o=>o.name),['각','새것']);
  assert.deepEqual(read.picked,[1]);
  assert.equal(readRows(c,[newRow()],c.options),undefined);
  // 다른 사람이 지우거나 고친 보기는 되살아나지 않는다. 내가 고친 줄은 남는다.
  const two=control(['가','나','다'],[0]),mine=rowsOf(two).map((r,i)=>i===2?{...r,line:'라'}:r);
  assert.deepEqual(readRows(control(['가','너'],[0]),mine,two.options)!.options.map(o=>o.name),['가','라','너']);
});

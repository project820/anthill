import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isNamed,measure,portNames} from './nodeSize.ts';
import {boxLinks,expandLinks} from './boardLinks.ts';
import {normalizeNode} from './ops.ts';
import type {FlowDoc} from './types.ts';

type Shape=Record<string,unknown>&{id:string};
const board=(nodes:Shape[])=>({flow:{id:'f',layout:'LR',mode:'concept',title:'',rev:0,created_at:'',updated_at:''},nodes:nodes.map(n=>normalizeNode({title:n.id,kind:'draft',x:0,y:0,...n} as never)),edges:[]}) as unknown as FlowDoc;
const nested=(folded:boolean,outer:Record<string,unknown>={})=>board([
  {id:'out',kind:'group',w:900,h:400,...outer},{id:'a',group:'out',x:36,y:76},
  {id:'in',kind:'group',group:'out',x:292,y:76,w:540,h:270,collapsed:folded},{id:'b',group:'in',x:36,y:76}]);

test('안쪽 그룹을 접으면 바깥 그룹도 보이는 만큼만 차지하고, 펼치면 저장된 크기로 돌아온다',()=>{
  const open=measure(nested(false)),shut=measure(nested(true));
  assert.deepEqual(open.get('out'),{width:900,height:400});
  const outer=shut.get('out')!,inner=shut.get('in')!;
  assert.ok(outer.width<700&&outer.height<300,JSON.stringify(outer));
  assert.ok(outer.width>=292+inner.width&&outer.height>=76+inner.height);
  assert.deepEqual(measure(nested(false)).get('out'),{width:900,height:400});
});
test('더 깊이 접힌 그룹도 바깥까지 줄이고, 접힌 것이 없는 그룹의 크기는 지킨다',()=>{
  const doc=board([{id:'top',kind:'group',w:2000,h:1000},...nested(true).nodes.map(n=>n.group?n:{...n,group:'top',x:36,y:76}) as never[],{id:'side',kind:'group',x:0,y:2000,w:800,h:500},{id:'c',group:'side',x:36,y:76}]),sizes=measure(doc);
  assert.ok(sizes.get('top')!.width<900);
  assert.deepEqual(sizes.get('side'),{width:800,height:500});
});
test('링크한 보드를 품은 그룹은 화면에서도 배치할 때도 같은 크기다',()=>{
  const source={...nested(true),flow:{...nested(true).flow,id:'x'}} as FlowDoc;
  const host=board([{id:'g',kind:'group',w:1300,h:700},{id:'q',kind:'group',group:'g',x:36,y:76,link:{flow:'x'}}]);
  const shown=expandLinks(host,id=>id==='x'?{title:'x',doc:source}:null);
  assert.ok(shown.nodes.some(n=>n.id==='q--in'&&n.collapsed));
  assert.deepEqual(measure(shown).get('g'),measure(boxLinks(shown)).get('g'));
  assert.deepEqual(measure(shown).get('g'),{width:1300,height:700});
});

test('a port explicitly named like a generated label remains visible', () => {
  const port = { id:'p', label:'입력 1' };
  assert.equal(isNamed(port), false);
  assert.equal(isNamed({ ...port, labelLiteral:false }), false);
  assert.equal(isNamed({ ...port, labelLiteral:true }), true);
  assert.deepEqual(portNames(board([{ id:'n', inputs:[{ ...port, labelLiteral:true }] }]).nodes[0],'in'), ['입력 1']);
});

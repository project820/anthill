/// <reference types="node" />
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {test} from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

const hooks=registerHooks({load(url,context,next){if(!url.endsWith('.css'))return next(url,context);return {format:'module',source:'',shortCircuit:true}}});
const choose=await import('./ChooseBoards.tsx').finally(()=>hooks.deregister());
const flow=(id:string,title:string)=>({id,title,updated_at:'2026-12-28T12:00:00.000Z'} as never);

test('프로젝트 묶음 체크는 전체와 일부 선택을 구분한다',()=>{
  assert.deepEqual(choose.groupCheckState(['a','b'],new Set(['a'])),{checked:false,indeterminate:true});
  assert.deepEqual(choose.groupCheckState(['a','b'],new Set(['a','b'])),{checked:true,indeterminate:false});
  assert.deepEqual(choose.groupCheckState([],new Set()),{checked:false,indeterminate:false});
});

test('보드를 하나씩 더하고 빼며, Shift를 누르면 그 사이가 함께 바뀐다',()=>{
  const ids=['a','b','c','d'];
  let now=choose.choose(ids,new Set(),'a',true);
  now=choose.choose(ids,now,'c',true);
  assert.deepEqual([...now],['a','c']);
  assert.deepEqual([...choose.choose(ids,now,'a',false)],['c']);
  assert.deepEqual([...choose.choose(ids,new Set(['d']),'a',true,'c')].sort(),['a','b','c','d']);
  assert.deepEqual([...choose.choose(ids,new Set(ids),'b',false,'d')],['a']);
  assert.deepEqual([...choose.choose(ids,new Set(),'b',true,'gone')],['b']);
});

const shelf={projects:[{id:'p1',name:'기획'},{id:'p2',name:'빈 프로젝트'}],boards:{a:'p1'},pinned:['a']};
test('프로젝트별로 한 번씩만 나오고, 고른 것이 없으면 묶을 수 없다',()=>{
  const flows=[flow('a','첫 보드'),flow('b','둘째 보드')];
  assert.deepEqual(choose.boardGroups(flows,shelf).map(g=>[g.name,g.flows.length]),[['기획',1],['프로젝트 없음',1]]);
  const html=renderToStaticMarkup(createElement(choose.ChooseBoards,{flows,shelf,edit:async()=>undefined,close(){},left:1}));
  assert.equal(html.match(/첫 보드<\/span>/g)?.length,1);
  assert.equal(html.match(/type="checkbox"/g)?.length,4);
  assert.match(html,/Mac 폴더에 연결한 보드 1개는/);
  assert.match(html,/<button type="button" class="primary" disabled=""/);
});

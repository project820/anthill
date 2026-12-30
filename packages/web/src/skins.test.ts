import {test} from 'node:test';
import assert from 'node:assert/strict';
import {contrast,normalizeEdge,normalizeNode,resolveNodeStyle,SKINS,skinOf,THEMES,type FlowDoc,type NodeKind} from '@aflow/core';
import {resolveCanvasTheme} from './canvasTheme.ts';
import {boxes} from './diagram.ts';
import {partOf,skinLook} from './Skin.tsx';
import {branchInks} from './branchInk.ts';
import {wirePaths} from './wirePaths.ts';

const kinds:NodeKind[]=['note','agent','approval','decision','gate','task','start','end','draft'];
const board=():FlowDoc=>({flow:{id:'f',layout:'LR',mode:'concept',title:'',rev:0,created_at:'',updated_at:''},
  nodes:kinds.map((kind,i)=>normalizeNode({id:kind,kind,title:kind,x:i*300,y:0,...(kind==='task'?{style:{shape:'cylinder'}}:{})})),
  edges:kinds.slice(1).map((id,i)=>normalizeEdge({id,source:kinds[i],target:id}))});
const wear=(doc:FlowDoc,skin?:string):FlowDoc=>({...doc,flow:{...doc.flow,canvas:{skin}}});
test('테마를 바꿔도 노드의 자리와 크기, 선의 짝은 그대로다',()=>{
  const plain=board();
  for(const {id} of SKINS){
    const doc=wear(plain,id);
    assert.deepEqual([...boxes(doc)],[...boxes(plain)],id);
    assert.deepEqual([...wirePaths(doc).keys()],[...wirePaths(plain).keys()],id);
  }
});
test('처음 모양과 모르는 테마는 원래대로 그린다',()=>{
  for(const id of [undefined,'classic','from-a-newer-version'])assert.equal(skinOf({skin:id}),undefined);
});
test('테마의 색은 고른 색 조합과 배경 어디서나 보인다',()=>{
  for(const {id} of SKINS)for(const base of [...THEMES.map(t=>t.id),undefined])for(const system of [true,false]){
    const canvas={skin:id},{theme,labelInk}=resolveCanvasTheme({theme:base,canvas},system),skin=skinOf(canvas),at=[id,base,system].join(' ');
    assert.ok(contrast(labelInk,theme.canvas)>=4.5,at);
    for(const ink of branchInks(theme))assert.ok(contrast(ink,theme.canvas)>=3,at+' '+ink);
    if(skin)for(const node of board().nodes)if(node.kind!=='gate'){
      const look=skinLook(resolveNodeStyle(node,theme),node,skin,theme.dark);
      assert.ok(contrast(look.fill,theme.canvas)>=2.5,at+' '+partOf(node).part+' '+contrast(look.fill,theme.canvas));
    }
  }
});
test('직접 고른 색은 테마에서도 남는다',()=>{
  const node={...board().nodes[0],style:{fill:'#123456'}},skin=skinOf({skin:'modern'})!;
  assert.equal(skinLook(resolveNodeStyle(node,THEMES[0]),node,skin,true).fill,'#123456');
});

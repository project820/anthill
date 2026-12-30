import {test} from 'node:test';
import assert from 'node:assert/strict';
import {contrast,normalizeEdge,normalizeNode,THEMES,type FlowDoc} from '@aflow/core';
import {branchInks,branchesOf} from './branchInk.ts';
import {resolveCanvasTheme} from './canvasTheme.ts';
import {wirePaths} from './wirePaths.ts';

const board=(nodes:string[],lines:string[]):FlowDoc=>({flow:{id:'f',layout:'LR',mode:'concept',title:'',rev:0,created_at:'',updated_at:''},
  nodes:nodes.map((id,i)=>normalizeNode({id,title:id,x:0,y:i*100})),edges:lines.map(id=>{const [source,target]=id.split('>');return normalizeEdge({id,source,target});})});
test('한 줄로 이어진 선은 한 색이고, 모이거나 갈라지는 곳에서 새 색이 시작된다',()=>{
  const all=branchesOf(board(['a','b','c','d','e','f'],['a>b','b>c','d>c','c>e','c>f']));
  assert.equal(all.get('a>b'),all.get('b>c'));
  assert.equal(new Set([all.get('b>c'),all.get('d>c'),all.get('c>e'),all.get('c>f')]).size,4);
  assert.equal(all.get('a>b'),0);
  // 되돌아오는 선이 있어도 끝난다.
  assert.equal(branchesOf(board(['a','b'],['a>b','b>a'])).size,2);
});
test('아주 긴 한 줄도 바로 한 색으로 묶는다',()=>{
  const ids=Array.from({length:4000},(_,i)=>'n'+i),doc=board(ids,ids.slice(1).map((id,i)=>'n'+i+'>'+id).reverse()),start=performance.now();
  assert.equal(new Set(branchesOf(doc).values()).size,1);
  assert.ok(performance.now()-start<400);
});
test('가지 색은 모든 테마와 배경에서 보인다',()=>{
  for(const base of THEMES)for(const color of [undefined,'#111111','#ffffff']){
    const {theme}=resolveCanvasTheme({theme:base.id,canvas:{color}},false),inks=branchInks(theme);
    assert.equal(new Set(inks).size,inks.length,base.id);
    for(const ink of inks)assert.ok(contrast(ink,theme.canvas)>=3,base.id+' '+ink);
  }
});
test('같은 곳으로 가는 두 선은 한 통로에서 겹치지 않는다',()=>{
  const doc=board([],[]);
  doc.nodes=([['a',0,0],['b',0,600],['c',1000,0]] as const).map(([id,x,y])=>normalizeNode({id,title:id,x,y}));
  doc.nodes.push(...Array.from({length:12},(_,i)=>normalizeNode({id:'w'+i,title:'w',x:500,y:-300+i*80})));
  doc.edges=['a','b'].map(source=>normalizeEdge({id:source,source,target:'c'}));
  const levels=[...wirePaths(doc).values()].map(({d})=>[...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(m=>[Number(m[1]),Number(m[2])]).filter(([x])=>x>560&&x<620).map(p=>p[1]));
  assert.ok(levels.every(l=>l.length));
  for(const y of levels[0])for(const other of levels[1])assert.ok(Math.abs(y-other)>=8,y+' '+other);
});

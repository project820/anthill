/// <reference types="node" />
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {nearbyGraph,windowKey} from './canvasWindow.ts';
import type {DiagramNode,DiagramEdge} from './CanvasElements.tsx';

test('화면 밖의 선 끝과 그룹 부모는 보존하고 그다음 연결은 중복해서 불러오지 않는다',()=>{
 const nodes=['a','b','c','d','e','g'].map((id,i)=>({id,data:{},parentId:i===1?'g':undefined})) as DiagramNode[];
 const positions=new Map(nodes.map((n,i)=>[n.id,{x:i*1200,y:0,width:170,height:64}]));
 const edges=[{id:'a-b',source:'a',target:'b'},{id:'b-c',source:'b',target:'c'}] as DiagramEdge[];
 const result=nearbyGraph(nodes,edges,positions,windowKey([0,0,1],640,480));
 assert.deepEqual(result.nodes.map(n=>n.id),['a','b','g']);
 assert.deepEqual(result.edges.map(e=>e.id),['a-b']);
 assert.equal(nodes.length,6);
 assert.equal(nearbyGraph(nodes,edges,positions,'').nodes,nodes);
});
test('화면을 가로지르는 긴 선과 타이핑 중인 노드를 유지한다',()=>{
 const nodes=['a','b','c'].map(id=>({id,data:{editing:id==='c'}})) as unknown as DiagramNode[];
 const positions=new Map(nodes.map((n,i)=>[n.id,{x:i*5000,y:0,width:170,height:64}]));
 const edges=[{id:'ab',source:'a',target:'b'}] as DiagramEdge[];
 const result=nearbyGraph(nodes,edges,positions,windowKey([-2000,0,1],800,400));
 assert.equal(result.nodes.length,3);assert.equal(result.edges.length,1);
});
import {readFileSync} from 'node:fs';
test('작업 지도나 규칙 패널을 열기 전에도 캔버스와 프로젝트 목록의 기본 레이아웃이 적용된다',()=>{
 const styles=(name:string)=>readFileSync(new URL('./'+name+'.css',import.meta.url),'utf8');
 assert.match(styles('styles'),/\.editor-mount:not\(\[hidden\]\)\s*\{\s*display:\s*contents/);
 assert.match(styles('projects'),/\.projects \.session-choice/);
 assert.match(styles('projects'),/\.projects \.story-archive/);
 for(const file of ['story','rules'])assert.doesNotMatch(styles(file),/\.editor-mount|\.projects\s/);
});

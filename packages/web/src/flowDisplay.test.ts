/// <reference types="node" />
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ReactFlowProvider} from '@xyflow/react';
import {FlowPulse} from './FlowPulse.tsx';
import {pulseMetrics,pulseTriangle,minimumZoom,zoomText,compactAt,visibleSegments} from './flowDisplay.ts';

test('일반 흐름과 실행 화살표가 직전 삼각형보다 50% 빠르다',()=>{
 for(const running of [false,true]){
  const previousSpeed=(running?16/.55:14/1.1)*1.5*1.15;
  for(const zoom of [2,1,.68,.31,.1,.04,.005]){
   const metric=pulseMetrics(4000,zoom,running);
   const expectedSpeed=previousSpeed*Math.max(1,zoom)*1.5;
   assert.ok(Math.abs(4000*zoom/metric.duration-expectedSpeed)<.00001);
   assert.equal(metric.count,Math.max(1,Math.round(4000*zoom/84)));
  }
 }
 assert.equal(pulseMetrics(0,.5).count,0);
});
test('정삼각형 한 변의 화면 크기는 모든 배율에서 직전 삼각형보다 30% 크다',()=>{
 for(const [zoom,previousSize] of [[2.5,6],[1.5,6],[1.2,4.8],[1,4],[.8125,3.25],[.68,3.25],[.31,3.25],[minimumZoom,3.25],[minimumZoom/2,3.25]]){
  assert.ok(Math.abs(pulseMetrics(4000,zoom).scale*zoom-previousSize*1.3)<.00001);
 }
});
test('닫힌 정삼각형의 중심은 곡선 위에 있고 꼭짓점은 순방향과 역방향 접선을 향한다',()=>{
 const radius=20,length=Math.PI*radius/2,side=4;
 const point=(at:number)=>({x:radius*Math.cos(at/radius),y:radius*Math.sin(at/radius)});
 for(const [at,back] of [[length/4,true],[length*.75,false]] as const){
  const d=pulseTriangle(point,length,at,side,back);
  assert.deepEqual(d.match(/[A-Z]/g),['M','L','L','Z']);
  const [tx,ty,ax,ay,bx,by]=d.slice(1,-1).split(/[ L]/).map(Number);
  for(const distance of [Math.hypot(tx-ax,ty-ay),Math.hypot(tx-bx,ty-by),Math.hypot(ax-bx,ay-by)]){
   assert.ok(Math.abs(distance-side)<.00001);
  }
  const {x,y}=point(at);
  assert.ok(Math.hypot((tx+ax+bx)/3-x,(ty+ay+by)/3-y)<.00001);
  const tangentX=-Math.sin(at/radius),tangentY=Math.cos(at/radius);
  const tipLength=side/Math.sqrt(3)*(back?-1:1);
  assert.ok(Math.hypot(tx-x-tangentX*tipLength,ty-y-tangentY*tipLength)<.00001);
 }
});
test('일반 흐름과 실행 삼각형에 활성 상태별 채우기 색을 적용한다',()=>{
 const path='M0 0L100 0';
 const cases=[[false,false,'flow-triangle'],[false,true,'flow-active'],[true,false,'run-triangle'],[true,true,'run-active']] as const;
 for(const [running,active,variable] of cases){
   const markup=renderToStaticMarkup(createElement(ReactFlowProvider,{
    children:createElement(FlowPulse,{path,running,active}),
   }));
   const marker=markup.match(/<path[^>]+class="flow-triangle"[^>]*>/)?.[0];
   assert.ok(marker);
   assert.ok(marker.includes(`fill="var(--${variable})"`));
   assert.ok(marker.includes('stroke="none"'));
   assert.equal(marker.includes('data-active="true"'),active);
 }
});
test('큰 보드를 축소하면 간소화하고 작은 배율을 0%로 표시하지 않는다',()=>{
 for(const zoom of [760/72268,481/72268,760/182594,481/182594]){
   assert.ok(compactAt(2000,4500,zoom));
   assert.notEqual(zoomText(zoom),'0%');
 }
 assert.ok(!compactAt(12,18,.18));
 assert.ok(!compactAt(2000,4500,.68));
});

test('한 화면에 잡힌 구간을 보존하고 18만 픽셀 선 전체를 프레임마다 표본화하지 않는다',()=>{
 let visits=0;
 const slots=visibleSegments(2200,84,at=>{visits++;return {x:70,y:at};},
  {a:1,b:0,c:0,d:1,e:0,f:-84000},1000,800);
 for(let i=1000;i<=1009;i++)assert.ok(slots.includes(i));
 assert.ok(slots.length<24&&visits<60);
});
test('양방향은 중간에서 양 끝을 향해 같은 수의 화살표를 그린다',()=>{
 for(const length of [30,55,84,244,300,500,900]){
   const metric=pulseMetrics(length,1,false,true);
   assert.ok(metric.count>=2);
   assert.equal(metric.count%2,0);
 }
 assert.equal(pulseMetrics(16,1,false,true).fixed,true);
});

test('34% 가로 개요에서 가장 짧은 연결에도 화살표가 남는다',()=>{
  const size=pulseMetrics(30,.34);
  assert.equal(size.count,1);
  assert.ok(Math.abs(size.scale*.34-4.225)<.00001);
});
test('양방향의 짧은 선에서는 방향을 겹치지 않게 두 개로 고정한다',()=>{
 const m=pulseMetrics(30,.34,false,true);
 assert.equal(m.count,2);
 assert.equal(m.fixed,true);
 assert.equal(pulseMetrics(72,.34,false,true).fixed,false);
 assert.equal(pulseMetrics(72,.34,false,true).count,2);
 assert.equal(pulseMetrics(10,.34,false,true).count,0);
});

test('크기가 변해도 아주 짧은 선을 새로 움직이지 않는다',()=>{
 assert.equal(pulseMetrics(20,.375).count,0);
 assert.equal(pulseMetrics(21,1,false,true).fixed,true);
});

import {readFileSync} from 'node:fs';
test('이동 표시는 선 위에서 공통 좌표를 쓰고 선택 레이어를 마지막에 그린다',()=>{
 const path='M0 0 L12 14';
 const html=renderToStaticMarkup(createElement(ReactFlowProvider,{
   children:createElement(FlowPulse,{path,x:32,y:88,active:true}),
 }));
 assert.match(html,/transform="translate\(32 88\)"/);
 const css=readFileSync(new URL('./styles.css',import.meta.url),'utf8');
 assert.match(readFileSync(new URL('./canvas.css',import.meta.url),'utf8'),/\.bridge-plane\s*\{[^}]*pointer-events:\s*none/);
 assert.match(css,/\.flow-triangle\s*\{[^}]*paint-order:\s*stroke fill/);
});

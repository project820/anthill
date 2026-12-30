/// <reference types="node" />
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Controller} from './BrainPanel.tsx';
import {ClusterContents} from './ClusterContents.tsx';
import {indexedSource} from './moduleIndex.ts';

const text='■ 🌱 파종\r\n- 시작: 낮 / 밤\r\n■ 관찰\r\n- 기록\r\n  - 시간대: 낮 / 밤 / 밤\r\n- 사진\r\n■ 정리';
const modules=indexedSource(text,[]);
function render(query='',start?:number,end=start===undefined?undefined:start+1){
  const b={moduleTurn:{id:'turn',text},line:start===undefined?undefined:{turnId:'turn',start,end}} as unknown as Controller;
  return renderToStaticMarkup(createElement(ClusterContents,{b,modules,query}));
}

test('반복된 값 중 선택한 위치만 펼쳐서 강조하고 원문 경로를 유지한다',()=>{
  const html=render('',text.lastIndexOf('밤'));
  assert.match(html,/class="cluster-content nodrag nopan nowheel"/);
  assert.equal(html.match(/aria-pressed="true"/g)?.length,1);
  assert.match(html,/aria-label="관찰" aria-expanded="true"/);
  assert.match(html,/aria-pressed="true" aria-label="관찰 › 기록 › 시간대 › 밤" title="밤"/);
  assert.doesNotMatch(html,/data-issue/);
});

test('분해된 한글 검색은 일치한 가지의 부모와 선택지만 유지한다',()=>{
  const html=render('시 간대'.normalize('NFD'));
  assert.match(html,/관찰 › 기록 › 시간대 › 낮/);
  assert.doesNotMatch(html,/사진|파종|정리/);
  assert.equal(render('없는 단어'),'');
  assert.equal(renderToStaticMarkup(createElement(ClusterContents,{b:{} as Controller,modules:[],query:''})),'');
});

test('항목 없는 제목도 원문 위치로 선택한다',()=>{
  const html=render('',text.lastIndexOf('■'),text.length);
  assert.match(html,/aria-pressed="true" aria-label="정리 제목" title="■ 정리"/);
});

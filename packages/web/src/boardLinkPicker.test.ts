import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {BoardLinkPicker,linkRows,stepTo} from './BoardLinkPicker.tsx';
import {EditOriginal} from './EditOriginal.tsx';

const boards=[{id:'me',title:'지금 보드'},{id:'a',title:'고객 응대 Flow'},{id:'b',title:'응대 원칙'},{id:'c',title:''}];
const blocked=new Map([['a','이 보드를 이미 담고 있습니다']]);
test('지금 보드는 빼고, 고를 수 없는 보드는 이유와 함께 맨 뒤에 둔다',()=>{
  assert.deepEqual(linkRows(boards,'me',blocked).map(row=>[row.id,row.reason]),[['b',undefined],['c',undefined],['a','이 보드를 이미 담고 있습니다']]);
});
test('적은 말이 모두 이름에 든 보드만 남긴다. 대소문자와 자모 분리는 가리지 않는다',()=>{
  const ids=(query:string)=>linkRows(boards,'me',new Map(),query).map(row=>row.id);
  assert.deepEqual(ids('응대'),['a','b']);
  assert.deepEqual(ids(' flow  고객 '),['a']);
  assert.deepEqual(ids('응대'.normalize('NFD')),['a','b']);
  assert.deepEqual(ids('제목 없음'),['c']);
  assert.deepEqual(ids('지금'),[]);
});
test('화살표와 Home, End로 옮기고 끝에서 멈춘다',()=>{
  assert.equal(stepTo('ArrowDown',0,3),1);
  assert.equal(stepTo('ArrowDown',2,3),2);
  assert.equal(stepTo('ArrowUp',0,3),0);
  assert.equal(stepTo('End',0,3),2);
  assert.equal(stepTo('Home',2,3),0);
  assert.equal(stepTo('a',1,3),undefined);
});
test('목록은 콤보박스로 읽히고, 고를 보드가 없으면 그렇다고 말한다',()=>{
  const html=renderToStaticMarkup(createElement(BoardLinkPicker,{boards,current:'me',blocked,pick(){}}));
  assert.match(html,/role="combobox"/);
  assert.equal(html.match(/role="option"/g)?.length,3);
  assert.equal(html.match(/aria-selected="true"/g)?.length,1);
  assert.match(html,/aria-disabled="true"[^>]*>.*이 보드를 이미 담고 있습니다/);
  assert.match(renderToStaticMarkup(createElement(BoardLinkPicker,{boards:[boards[0]],current:'me',blocked,pick(){}})),/링크할 다른 보드가 없습니다/);
});
test('원본을 열기 전에 어디까지 바뀌는지 알린다. 아직 모르는 개수는 적지 않는다',()=>{
  const said=(others:number|undefined)=>renderToStaticMarkup(createElement(EditOriginal,{title:'응대 원칙',others,open(){},close(){}})).replace(/<[^>]+>/g,'');
  assert.match(said(3),/응대 원칙.*영구적으로 바뀝니다.*다른 보드 3개에도 바로 반영됩니다/);
  assert.match(said(undefined),/다른 보드에도 바로 반영됩니다/);
  assert.match(said(0),/이 보드에도 바로 반영됩니다/);
});

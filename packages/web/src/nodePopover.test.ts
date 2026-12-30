/// <reference types="node" />
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {placePopover,popoverIndex,popoverKey,NodeExcerpt} from './NodePopover.tsx';

const canvas={left:160,right:900,top:60,bottom:600};
test('노드 오른쪽을 우선하고 상세 패널 앞에서 왼쪽으로 뒤집는다',()=>{
  const a=placePopover({left:200,right:320,top:50,bottom:120},canvas,300,200);
  assert.ok(a.left>320&&a.top>60);
  const b=placePopover({left:700,right:830,top:550,bottom:580},canvas,300,200);
  assert.ok(b.left+300<700&&b.top+200<600);
});
test('양옆이 좁으면 노드 아래에 놓고 캔버스 안에 맞춘다',()=>{
  const p=placePopover({left:470,right:600,top:120,bottom:180},canvas,360,280);
  assert.ok(p.left>160&&p.left+360<900&&p.top>180&&p.top+280<600);
});
test('단계와 선 번호는 0부터 시작하고 빈 속성을 0으로 해석하지 않는다',()=>{
  assert.equal(popoverIndex('0'),0);
  assert.equal(popoverIndex('17'),17);
  for(const invalid of [undefined,'',' ','-1','0.5','1e2','2a','9007199254740992'])assert.equal(popoverIndex(invalid),undefined);
});
test('전체 원문의 반복 인용과 줄바꿈을 보존하고 미리보기에는 원문 전체를 싣지 않는다',()=>{
  const props={quote:'<문장>',source:'<문장>\n가운데\n<문장>'};
  const preview=renderToStaticMarkup(createElement(NodeExcerpt,{...props,pinned:false}));
  assert.ok(!preview.includes('가운데'));
  const full=renderToStaticMarkup(createElement(NodeExcerpt,{...props,pinned:true}));
  assert.ok(full.includes('<mark>&lt;문장&gt;</mark>\n가운데\n<mark>&lt;문장&gt;</mark>'));
});

test('한글 조합이나 처리된 키는 무시하고 상세 단축키만 인식한다',()=>{
  const key={key:'F10',shiftKey:true,defaultPrevented:false,isComposing:false,keyCode:121};
  assert.equal(popoverKey(key),'pin');
  assert.equal(popoverKey({...key,shiftKey:false}),undefined);
  assert.equal(popoverKey({...key,key:'ContextMenu',shiftKey:false}),'pin');
  assert.equal(popoverKey({...key,key:'Escape'}),'dismiss');
  assert.equal(popoverKey({...key,key:'Escape',isComposing:true}),undefined);
  assert.equal(popoverKey({...key,keyCode:229}),undefined);
  assert.equal(popoverKey({...key,defaultPrevented:true}),undefined);
  for(const name of ['Enter','Tab','Delete','F2'])assert.equal(popoverKey({...key,key:name}),undefined);
});

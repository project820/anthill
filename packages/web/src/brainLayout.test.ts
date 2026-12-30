/// <reference types="node" />
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {branchLayout, branchViewport, liveBoxes} from './brainLayout.ts';

const anchor = {x:90,y:200,width:160,height:68};

test('가상 그룹의 이동과 그룹 안 노드의 드래그 좌표를 합산하고 숨긴 노드는 제외한다', () => {
  const nodes = [
    {id:'group',position:{x:60,y:120},width:380,height:260},
    {id:'child',parentId:'group',position:{x:30,y:80},width:160,height:68},
    {id:'hidden',hidden:true,position:{x:0,y:0}},
  ];
  assert.deepEqual(liveBoxes(nodes).get('child'),anchor);
  nodes[0].position.x += 42;
  nodes[1].position.y -= 16;
  const moved = liveBoxes(nodes);
  assert.deepEqual(moved.get('child'),{...anchor,x:132,y:184});
  assert.equal(moved.has('hidden'),false);
});

test('실측 높이가 다른 후보들은 오른쪽에서 기존 노드와 서로를 피한다', () => {
  const block = {x:320,y:186,width:220,height:98};
  const cards = branchLayout(anchor,[anchor,block],[68,104,86,144]);
  assert.equal(cards.length,4);
  cards.forEach((card,i) => {
    assert.ok(card.x > anchor.x+anchor.width);
    assert.ok(card.y+card.height < block.y || card.y > block.y+block.height || card.x>block.x+block.width);
    if (i) assert.ok(card.y > cards[i-1].y+cards[i-1].height);
  });
});

test('현재 시야를 보존하고 좁은 화면에서만 도구 여백을 확보한다', () => {
  const cards = branchLayout(anchor,[anchor],[72,86,68]);
  const view = {x:0,y:0,zoom:1};
  assert.equal(branchViewport(anchor,cards,view,800,540),null);
  const next = branchViewport(anchor,cards,view,380,360)!;
  assert.ok(next.zoom <= 1 && next.zoom >= .65);
  assert.ok(next.x+anchor.x*next.zoom >= 15);
  for (const card of cards) {
    assert.ok(next.x+(card.x+card.width)*next.zoom <= 365);
    assert.ok(next.y+card.y*next.zoom >= 59);
    assert.ok(next.y+(card.y+card.height)*next.zoom <= 289);
  }
  assert.equal(branchViewport(anchor,cards,{...view,x:-900},380,360),null);
});

test('후보 보류 후 남은 가지는 기존 앵커 상대 위치를 유지한다', () => {
  const cards = branchLayout(anchor,[anchor],[68,88,68]);
  const moved = {...anchor,y:anchor.y+10};
  const kept = branchLayout(moved,[moved],[68,68],[cards[0].y-anchor.y,cards[2].y-anchor.y]);
  assert.deepEqual(kept.map(card=>card.y),[cards[0].y+10,cards[2].y+10]);
});

test('두 줄로 접힌 도구 위로 후보를 옮긴다', () => {
  const cards = branchLayout(anchor,[anchor],[76]);
  const next = branchViewport(anchor,cards,{x:0,y:0,zoom:1},700,360,112)!;
  assert.ok(next && next.y+(cards[0].y+cards[0].height)*next.zoom<=248);
});

test('지나치게 높은 후보 묶음도 앵커를 도구 아래로 밀지 않는다', () => {
  const cards = branchLayout(anchor,[anchor],[250,250,250]);
  const next = branchViewport(anchor,cards,{x:0,y:0,zoom:1},380,360)!;
  assert.ok(next.y+(anchor.y+anchor.height)*next.zoom<=288);
});

test('선택한 가지와 후보를 맞출 때 바로 앞의 주제도 들어가면 잘라내지 않는다',()=>{
  const at={x:248,y:104,width:176,height:64};
  const cards=branchLayout(at,[at],[70,70,70]);
  const next=branchViewport(at,cards,{x:0,y:80,zoom:1},728,668,76,0)!;
  assert.ok(next.x>=15);
  assert.ok(next.x+(cards[0].x+cards[0].width)*next.zoom<=713);
  assert.ok(next.zoom>.9);
});

test('세로 배치를 선택하면 모든 후보가 부모 아래에 있고 왼쪽부터 순서대로 이어진다',()=>{
  const cards=branchLayout(anchor,[anchor],[72,96,72],[],undefined,'TB');
  assert.ok(cards.every(c=>c.y>anchor.y+anchor.height));
  assert.equal(cards[0].y,cards[2].y);
  assert.ok(cards[1].x>=cards[0].x+cards[0].width+14);
  assert.ok(cards[2].x>=cards[1].x+cards[1].width+14);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BrainGraph } from '@aflow/core';
import { checkedGraph, generatedGraph } from './brain-graph.ts';

const steps = [
  { actor: '독자', title: '낭독 신청', parts: [1] },
  { actor: '지기', title: '일정 확인', parts: [0, 1] },
  { actor: '모임', title: '낭독 진행', parts: [2] },
  { actor: '독자', title: '다른 날 선택', parts: [2] },
];
const links = [
  { from: 0, to: 1, label: '신청한다', basis: 1 },
  { from: 1, to: 2, label: '빈자리 있으면 연다', basis: 2 },
  { from: 1, to: 3, label: '만석이면 미룬다', basis: 2 },
  { from: 3, to: 0, label: '다시 신청한다', basis: 2 },
];
const graph: BrainGraph = { steps, links };

test('원문 파트 순서와 무관하게 분기와 근거 있는 순환을 보존한다', () => {
  assert.deepEqual(checkedGraph(graph, 3), graph);
  const line = { steps: steps.slice(0, 2), links: links.slice(0, 1) };
  assert.deepEqual(checkedGraph(line, 2), line);
  assert.deepEqual(checkedGraph({ ...line, links: [{ ...links[0], label: ' 신청한다 ' }] }, 2), line);
});

test('고립점과 순환을 이루지 않는 역방향 링크를 거부한다', () => {
  assert.equal(checkedGraph({ steps, links: links.slice(0, 2) }, 3), undefined);
  assert.equal(checkedGraph({ steps, links: [links[0], links[1], { ...links[3], to: 2 }] }, 3), undefined);
});

test('잘못된 그래프에는 원문이나 편집 명령을 섞어 반환하지 않는다', () => {
  for (const bad of [
    null, 1, {}, { steps, links: [] }, { steps: [], links: [] }, { steps: steps.slice(0, 1), links },
    { steps: Array(9).fill(steps[0]), links }, { ...graph, ops: [] },
    { steps: [steps[1], ...steps.slice(1)], links }, { steps, links: [...links, links[0]] },
    ...[{ title: ' ' }, { actor: '\u200b' }, { parts: [] }, { parts: [2, 2] }, { parts: [3] }, { parts: [-1] },
      { parts: [0.5] }, { parts: '0' }, { title: '가'.repeat(49) }, { quote: '비공개' }]
      .map(change => ({ steps: [{ ...steps[0], ...change }, ...steps.slice(1)], links })),
    ...[{ from: 1 }, { from: -1 }, { to: 4 }, { to: 0.5 }, { basis: 3 }, { basis: '0' }, { basis: -1 },
      { label: '\u0000' }, { label: '' }, { ops: [] }]
      .map(change => ({ steps, links: [{ ...links[0], ...change }, ...links.slice(1)] })),
  ]) assert.equal(checkedGraph(bad, 3), undefined);
  for (const count of [0, -1, 1.5, Infinity]) assert.equal(checkedGraph(graph, count), undefined);
});

test('열 단계에서 세 가지 분기를 합친 뒤 두 저장 경로로 이어진다',()=>{
 const steps=Array.from({length:10},(_,i)=>({title:'동작'+i,actor:'사용자',parts:[0]}));
 const links=[[0,1],[1,2],[2,3],[3,4],[3,5],[3,6],[4,7],[5,7],[6,7],[7,8],[7,9]]
   .map(([from,to])=>({from,to,label:'선택',basis:0}));
 assert.deepEqual(checkedGraph({steps,links},1),{steps,links});
});

test('단계와 연결 상한을 넘기거나 일부만 유효해도 잘라서 반환하지 않는다',()=>{
  const many = Array.from({length:16},(_,i)=>({title:'동작'+i,actor:'작업자',parts:[0]}));
  const edges = Array.from({length:25},(_,i)=>({from:i<15?i:i-15,to:i<15?i+1:i-13,label:'전달',basis:0}));
  const full = {steps:many,links:edges.slice(0,24)};
  assert.deepEqual(checkedGraph(full,1),full);
  assert.equal(checkedGraph({steps:many,links:edges},1),undefined);
  assert.equal(checkedGraph({steps:[...many,{...many[0],title:'추가'}],links:[...edges.slice(0,15),{...edges[0],to:16}]},1),undefined);
});

test('신규 응답에서만 순환 밖의 순서를 바로잡고 연결 양끝과 근거는 그대로 둔다', () => {
  const raw = { steps: [steps[2],steps[0],steps[1],steps[3]], links: [
    { ...links[0], from: 1, to: 2, label: '\t신청한다\n' },
    { ...links[1], from: 2, to: 0, label: '빈자리\r\n있으면 연다' },
    { ...links[2], from: 2, to: 3 },
    { ...links[3], from: 3, to: 1 },
  ] };
  const before = structuredClone(raw);
  assert.equal(checkedGraph(raw,3),undefined);
  const normalized = generatedGraph(raw,3)!;
  assert.deepEqual(raw,before);
  assert.deepEqual(checkedGraph(normalized,3),normalized);
  assert.deepEqual(generatedGraph(normalized,3),normalized);
  assert.deepEqual(normalized.links.map(({from,to,label,basis})=>
    [normalized.steps[from],normalized.steps[to],label,basis]),
    links.map(({from,to,label,basis})=>[steps[from],steps[to],label,basis]));
});

test('형식 정규화가 서로 다른 근거, 잘못된 번호, 빈 문구를 대신 정하지 않는다', () => {
  for (const change of [{label:'\n\t'}, {label:'가'.repeat(25)}, {label:'가\u0000나'}, {basis:3}, {basis:'1'},
    {from:1}, {to:4}, {from:2,to:2}, {from:1,to:2,basis:0}]) {
    const bad = { steps,links:[{...links[0],...change},...links.slice(1)] };
    assert.equal(generatedGraph(bad,3),undefined);
  }
  assert.equal(generatedGraph({...graph,links:[...links,{...links[1],basis:1}]},3),undefined);
  assert.equal(generatedGraph({steps,links:links.slice(0,2)},3),undefined);
  assert.equal(generatedGraph(graph,17),undefined);
});

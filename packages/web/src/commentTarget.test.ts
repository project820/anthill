/// <reference types="node" />
import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import type {Thread} from '@aflow/core';
import {threadAt,commentKey,sameTarget,commentPoint} from './commentTarget.ts';
import {boardSource} from './unifiedPlan.ts';

test('기준 노드를 공유해도 모듈별 주석과 입력 중인 초안을 분리한다',()=>{
 const node={type:'node' as const,id:'same'};
 const key=(step:number,map='map')=>({...node,module:{step,map}});
 const cases=[null,node,key(-1),key(0),key(1),key(0,'redrawn'),{type:'edge' as const,id:'same'}];
 assert.equal(new Set(cases.map(commentKey)).size,cases.length);
 for(const left of cases)for(const right of cases)assert.equal(sameTarget(left,right),left===right);
 const t={target_type:'node',target_id:'same',anchor:{module:key(0).module}} as Thread;
 assert.deepEqual(threadAt(t),key(0));
 assert.equal(threadAt({...t,status:'orphaned'}),null);
});

import {moduleNode,type BrainTurn} from '@aflow/core';
import {createDrafts} from './roomDrafts.ts';
test('이전 그래프의 단계 번호를 원문 순번으로 재사용하지 않는다',()=>{
 const source={status:'done',id:'t0',createdAt:'map',targetId:'root',outline:{parts:[{nodeId:'a'},{nodeId:'b'}]}} as unknown as BrainTurn;
 assert.equal(moduleNode(source,[source],'map',0),'a');
 source.previousGraph={steps:[],links:[]};
 assert.equal(moduleNode(source,[source],'map',0),undefined);
});
test('팝업과 사이드바는 전송 상태와 초안 작성 판본을 공유한다',()=>{
 const drafts=createDrafts();
 drafts.set('a','먼저',1);drafts.set('a','뒤에',4);
 assert.equal(drafts.read('a').baseRev,1);
 assert.ok(drafts.begin('a'));
 assert.equal(drafts.begin('a'),false);
 assert.ok(drafts.begin('b'));
 drafts.finish('a');
 assert.ok(drafts.begin('a'));
 drafts.set('a','',6);drafts.set('a','다시',7);
 assert.equal(drafts.read('a').baseRev,7);
});

import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Threads} from './Threads.tsx';
import type {Api} from './api.ts';
import type {FlowDoc} from '@aflow/core';
test('동명 모듈과 노드의 주석을 분리하고 편집자는 모듈에 답글을 남긴다',()=>{
 const doc={flow:{id:'board',rev:4},nodes:[{id:'a',title:'명함 앱 열기'}],edges:[]} as unknown as FlowDoc;
 const node={type:'node' as const,id:'a'};
 const module={...node,module:{map:'test-v1',step:0}};
 const thread={id:'t1',target_type:'node',target_id:'a',status:'open',anchor:{},created_at:new Date().toISOString(),
    messages:[{id:'m0',body:'노드만',author:'사용자',created_at:new Date().toISOString()}]} as unknown as Thread;
 const threads=[thread,{...thread,id:'t2',anchor:{module:module.module},messages:[{...thread.messages[0],body:'모듈만'}]}];
 const render=(selection:typeof node|typeof module,human:boolean)=>renderToStaticMarkup(createElement(Threads,{
   selection,human,doc,api:{} as Api,threads,preview:null,setPreview:()=>{},previewError:'',pendingEdits:false,update:()=>{}
 }));
 const one=render(node,true),two=render(module,true),three=render(module,false);
 assert.match(one,/노드만/);assert.doesNotMatch(one,/모듈만/);
 assert.match(two,/모듈만/);assert.doesNotMatch(two,/노드만/);
 assert.match(two,/주석 등록/);assert.doesNotMatch(three,/주석 등록/);assert.match(three,/답글/);
});
import {trackMentionBoundaries,findMention,replaceMention} from './mentions.ts';
test('멘션을 쓰다 창을 닫고 다른 입력창으로 복귀해도 뒤쪽 원문을 지킨다',()=>{
 const drafts=createDrafts();
 const text='@Co검토해주세요';
 const boundaries=trackMentionBoundaries({value:'검토해주세요',start:0,end:0},text,3);
 drafts.set('thread',text,4,boundaries);
 drafts.set('other','별도 입력',5);
 const reopened=drafts.read('thread');
 const match=findMention(reopened.value,3,3,reopened.boundaries)!;
 assert.deepEqual(replaceMention(reopened.value,match,'Codex'),{value:'@Codex 검토해주세요',caret:7});
 drafts.complete('thread',reopened);
 assert.equal(drafts.read('thread').boundaries,undefined);
});


function commentFixture(t:TestContext){
 class HitElement extends EventTarget {
   isContentEditable=false;
   constructor(readonly selectors:string[],readonly dataset:Record<string,string>={},readonly parent?:HitElement){
     super();
   }
   matches(selector:string){return selector.split(',').some(key=>this.selectors.includes(key));}
   closest(selector:string):HitElement|undefined{return this.matches(selector)?this:this.parent?.closest(selector);}
 }
 const original=Object.getOwnPropertyDescriptor(globalThis,'Element');
 Object.defineProperty(globalThis,'Element',{configurable:true,value:HitElement});
 t.after(()=>{
   if(original)Object.defineProperty(globalThis,'Element',original);
   else Reflect.deleteProperty(globalThis,'Element');
 });
 const doc:FlowDoc={flow:{id:'board',title:'보드',layout:'LR',brainstorm:true,rev:4,created_at:'',updated_at:''},nodes:[
   normalizeNode({id:'a',kind:'task',title:'노드 A'}),
   normalizeNode({id:'b',kind:'note',title:'노드 B'}),
   normalizeNode({id:'group',kind:'group',title:'하위 모듈'}),
 ],edges:[]};
 const frame=new HitElement(['.canvas']);
 const pane=new HitElement(['.react-flow__pane'],{},frame);
 const hit=(el:HitElement)=>commentPoint(el,60,60,doc);
 return {HitElement,frame,pane,doc,hit};
}

test('직접 우클릭한 노드와 그룹의 주석을 열고 노트는 상세 보기도 제공한다',t=>{
 const {HitElement,frame,pane,doc,hit}=commentFixture(t);
 const group=new HitElement(['.react-flow__node[data-id]'],{id:'group'},pane);
 const node=new HitElement(['.react-flow__node[data-id]'],{id:'b'},group);
 const point=hit(new HitElement([],{},node));
 assert.deepEqual(point?.target,{type:'node',id:'b'});
 assert.equal(point?.detail,node);
 assert.equal(point?.trigger,node);
 assert.equal(point?.frame,frame);
 assert.equal(point?.rev,doc.flow.rev);
 assert.equal(point?.title,'노드 B');
 assert.deepEqual(hit(group)?.target,{type:'node',id:'group'});
 assert.equal(hit(new HitElement(['.react-flow__node[data-id]'],{id:'missing'},pane)),undefined);
 assert.equal(hit(pane),undefined);
});

test('노드 안의 편집기와 폼, 캔버스 도구의 우클릭은 주석을 열지 않는다',t=>{
 const {HitElement,frame,pane,hit}=commentFixture(t);
 const node=new HitElement(['.react-flow__node[data-id]'],{id:'b'},pane);
 const form=new HitElement(['form'],{},node);
 const editable=new HitElement(['[contenteditable]'],{},node);
 editable.isContentEditable=true;
 const toolbox=new HitElement([],{},frame);
 for(const el of [
   new HitElement(['input'],{},node),new HitElement(['select'],{},node),
   new HitElement(['button'],{},form),new HitElement([],{},editable),
   new HitElement(['[role=textbox]'],{},node),new HitElement(['button'],{},toolbox),
 ])assert.equal(hit(el),undefined);
});

test('같은 근거를 쓰는 역방향 브랜치와 모듈의 주석이 분리되고 라벨을 바꿔도 보존된다',()=>{
 const source={status:'done',id:'source',createdAt:'source-map',targetId:'root',
   outline:{parts:[{nodeId:'a',title:'첫 단계',parent:-1},{nodeId:'b',title:'둘째 단계',parent:0}]},
   graph:{steps:[{title:'첫 단계',actor:'나',parts:[0]},{title:'두 번째',actor:'너',parts:[1]}],
     links:[{from:0,to:1,label:'전달',basis:1},{from:1,to:0,label:'재시도',basis:1}]}
 } as unknown as BrainTurn;
 const anchor=(step:number,index:number)=>moduleTarget(boardSource([source])!,[source],step,index);
 const first=anchor(0,0)!,other=anchor(1,1)!;
 assert.deepEqual(first,{type:'node',id:'b',module:{map:'source-map',step:0,link:0}});
 assert.equal(sameTarget(first,other),false);
 const module={type:'node' as const,id:'b',module:{map:'source-map',step:0}};
 assert.notEqual(commentKey(module),commentKey(first));
 assert.equal(sameTarget(first,module),false);
 source.graph!.links[0].label='새 설명';
 assert.equal(sameTarget(first,anchor(0,0)!),true);
 assert.equal(anchor(0,2),undefined);
});

test('일반 연결선과 선 위 설명은 같은 주석 대상으로 연결된다',t=>{
 const {HitElement,pane,doc,hit}=commentFixture(t);
 doc.edges=[normalizeEdge({id:'e1',source:'a',target:'b',label:'선 이름'})];
 const label=new HitElement(['[data-comment-edge]'],{commentEdge:'e1'},pane);
 const line=new HitElement(['.react-flow__edge[data-id]'],{id:'e1'},pane);
 assert.deepEqual(hit(label)?.target,{type:'edge',id:'e1'});
 assert.deepEqual(hit(line)?.target,hit(label)?.target);
 assert.equal(hit(label)?.title,'선 이름');
});

import {discussionFor,moduleTarget,threadMatches} from './commentTarget.ts';
import {normalizeNode,normalizeEdge} from '@aflow/core';

test('편집 전 첫 주석도 단계와 선의 영속 대상에 붙고 재지정 뒤 원래 주석을 표시한다',()=>{
 const source={status:'done',id:'t0',createdAt:'map',targetId:'root',outline:{parts:[{nodeId:'a'},{nodeId:'b'}]},
   graph:{steps:[{title:'첫 단계',actor:'나',parts:[0]},{title:'둘째',actor:'너',parts:[1]}],
     links:[{from:0,to:1,label:'전달',basis:1}]}} as unknown as BrainTurn;
 const plan=boardSource([source])!;
 const doc={nodes:[normalizeNode({id:'a'}),normalizeNode({id:'b'}),normalizeNode({id:'root'}),
   normalizeNode({id:'g',kind:'group',title:'고친 이름',stageRef:{map:'map',step:0},basis:['b']})],
   edges:[normalizeEdge({id:'w',source:'b',target:'g',branchRef:{map:'map',step:0,link:0},label:'경로'})]} as FlowDoc;
 const frame={type:'node' as const,id:'g'},wire={type:'edge' as const,id:'w'};
 const first=discussionFor(doc,frame,plan,[source]),second=discussionFor(doc,wire,plan,[source]);
 assert.deepEqual(first.target,{type:'node',id:'a',module:{map:'map',step:0}});
 assert.equal(first.title,'고친 이름');
 assert.deepEqual(second.target,{type:'node',id:'b',module:{map:'map',step:0,link:0}});
 const anchored={target_type:'node',target_id:'a',anchor:{module:first.target!.module}} as Thread;
 const direct={target_type:'node',target_id:'g',anchor:{}} as Thread;
 assert.ok(threadMatches(anchored,first.target,first.alias));
 assert.ok(threadMatches(direct,first.target,first.alias));
 assert.ok(!threadMatches(anchored,second.target,second.alias));
 assert.ok(!threadMatches({...anchored,anchor:{}},first.target,first.alias));
 assert.deepEqual(discussionFor(doc,frame,{...plan,older:true},[source]).target,frame);
 assert.deepEqual(discussionFor(doc,null,plan,[source]).target,null);
});

test('새 분석 뒤 같은 번호의 다른 단계와 분리해 이전 모듈과 선의 주석을 읽는다',()=>{
 const doc={nodes:[normalizeNode({id:'a'}),normalizeNode({id:'b'}),
   normalizeNode({id:'old',title:'이전 단계',kind:'group',stageRef:{map:'old',step:0}}),
   normalizeNode({id:'copy',title:'이전 단계',kind:'group'})],
   edges:[normalizeEdge({id:'wire',source:'a',target:'b',branchRef:{map:'old',step:0,link:0}})]} as FlowDoc;
 const message=(map:string,link?:number)=>({target_type:'node',target_id:'a',status:'open',anchor:{module:{map,step:0,...(link!=null?{link}:{})}}} as Thread);
 const comments=[message('new'),message('new',0),message('old'),message('old',0)];
 const old=discussionFor(doc,{type:'node',id:'old'},undefined,[],comments);
 const wire=discussionFor(doc,{type:'edge',id:'wire'},undefined,[],comments);
 const copy=discussionFor(doc,{type:'node',id:'copy'},undefined,[],comments);
 assert.deepEqual(old.target,{type:'node',id:'old'});
 assert.deepEqual(wire.target,{type:'edge',id:'wire'});
 assert.deepEqual(comments.filter(t=>threadMatches(t,old.target,old.alias)),[comments[2]]);
 assert.deepEqual(comments.filter(t=>threadMatches(t,wire.target,wire.alias)),[comments[3]]);
 assert.deepEqual(comments.filter(t=>threadMatches(t,copy.target,copy.alias)),[]);
 assert.equal(threadMatches({...comments[2],status:'orphaned'},old.target,old.alias),false);
});

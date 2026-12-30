/// <reference types="node" />
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyOps,lint,normalizeEdge,normalizeNode,type FlowDoc,type Op} from '@aflow/core';
import {createEditHistory} from './editHistory.ts';
import {fieldConflicts,fieldKey} from './titleConflicts.tsx';
import {endpointPortList} from './field-values.ts';
import {edgePort} from './diagram.ts';
import {editRecovery} from './realtime.ts';
import {wireCaption} from './wirePaths.ts';

const flow:FlowDoc['flow']={id:'test',title:'작은 전시회',mode:'concept',brainstorm:true,layout:'LR',rev:3,created_at:'',updated_at:''};
const base:FlowDoc={flow,nodes:[normalizeNode({id:'one',title:'주제'})],edges:[]};
test('편집기를 처음 열어 그룹 설명만 변경하면 그룹과 설명이 한 판본으로 전송된다',()=>{
 const history=createEditHistory(()=>{});
 let result:FlowDoc|undefined;
 history.observe(base,(ops,rev)=>{assert.equal(rev,3);result=applyOps(base,ops);return true;});
 const batch:Op[]=[{op:'node.update',id:'group',set:{body:'검수 완료'}}];
 const projection:Op[]=[{op:'node.add',node:{id:'group',title:'첫 그룹',kind:'group'}}];
 assert.throws(()=>applyOps(base,batch),/not found/);
 assert.ok(history.apply(batch,projection));
 assert.equal(result!.nodes.find(n=>n.id==='group')?.body,'검수 완료');
});

test('포커스를 잃어도 거부된 선과 그룹 초안은 별도 키로 복구된다',()=>{
 const a=fieldKey({flowId:'test',edgeId:'e1'},'의미');
 const b=fieldKey({flowId:'test',edgeId:'e2'},'의미');
 const c=fieldKey({flowId:'test',nodeId:'n'},'역할');
 assert.ok(a&&b&&c);
 assert.notEqual(a,b);assert.notEqual(a,c);
 fieldConflicts.set(a,'수정한 설명');
 assert.equal(fieldConflicts.get(b),undefined);
 assert.equal(fieldConflicts.get(fieldKey({flowId:'test',edgeId:'e1'},'의미')!), '수정한 설명');
 fieldConflicts.delete(a);
});

test('안쪽 면에서 연결한 그룹의 도착 포트는 내부 출력 목록을 사용한다',()=>{
 const group=normalizeNode({id:'g',kind:'group',title:'검토',inputs:[{id:'i',label:'받기'}],outputs:[{id:'o',label:'보내기'},{id:'o2',label:'보류'}]});
 const edge=normalizeEdge({id:'e',source:'one',target:'g',target_inner:true,target_port:'o'});
 const doc={...base,nodes:[...base.nodes,group],edges:[edge]};
 assert.equal(endpointPortList(group,base.nodes[0],'target'),'inputs');
 assert.equal(endpointPortList(group,base.nodes[0],'target',edgePort(doc,edge,'target').inner),'outputs');
 assert.deepEqual(lint(applyOps(doc,[{op:'edge.update',id:'e',set:{target_port:'o2'}}])).issues,[]);
 assert.ok(lint(applyOps(doc,[{op:'edge.update',id:'e',set:{target_port:'i'}}])).issues.some(i=>i.code==='unknown_port'));
});

test('첫 저장 거절은 추가된 그룹의 변경 제목과 독립적인 포트 개명을 복구한다',()=>{
 const ops:Op[]=[{op:'node.add',node:{id:'frame',kind:'group',title:'단계 1',inputs:[{id:'in',label:'입력 1'}]}},
    {op:'node.update',id:'frame',set:{title:'수정 제목'}},
    {op:'node.update',id:'frame',set:{inputs:[{id:'in',label:'직접 개명'}]}}];
 const a=editRecovery(base,ops,false);
 assert.deepEqual(a.expectedTitles,[]);
 assert.deepEqual(a.drafts,['수정 제목','직접 개명']);
 const installed=applyOps(base,[ops[0]]);
 const b=editRecovery(installed,ops.slice(1),false);
 assert.deepEqual(b.expectedTitles,[['frame','단계 1']]);
 assert.deepEqual(b.drafts,a.drafts);
});

test('직접 만든 출력의 이름은 선에 따라오고 사용자가 붙인 선 이름을 우선한다',()=>{
 const a=normalizeNode({id:'a',kind:'group',outputs:[{id:'pass',label:'심사 통과'},{id:'out',label:'출력 2'}]});
 const doc={...base,nodes:[a,...base.nodes]};
 const e=normalizeEdge({id:'e',source:a.id,source_port:'pass',target:'one'});
 assert.equal(wireCaption(doc,e),'심사 통과');
 assert.equal(wireCaption(doc,{...e,label:'검수 완료'}),'검수 완료');
 assert.equal(wireCaption(doc,{...e,source_port:'out'}),'');
 assert.equal(e.label,'');
});

test('암시적 기본 포트와 수정된 정의·형식·조건은 서버 거절 시 초안에 남는다',()=>{
 const old=normalizeNode({id:'n',kind:'group',inputs:[],outputs:[{id:'x',label:'기존'}]});
 const edit:Op[]=[{op:'node.update',id:'n',set:{inputs:[{id:'in',label:'다시 쓴 입력'}],outputs:[{id:'x',label:'기존',description:'결과를 보낸다',schema:{type:'string'},when:'승인'}]}}];
 assert.deepEqual(editRecovery({...base,nodes:[old]},edit,false).drafts,['다시 쓴 입력','결과를 보낸다','승인','{"type":"string"}']);
});

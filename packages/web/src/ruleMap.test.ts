/// <reference types="node" />
import {test} from 'node:test';
import assert from 'node:assert/strict';
import { appLocales, tr, type Flow } from '@aflow/core';
import { compareRule, eventId, eventMention, eventName, eventResult, follows, ruleGraph, ruleNote, type Rule, type Observation, type Source } from './ruleMap.ts';
import { displayDocument, boxes } from './diagram.ts';

const flow:Flow={id:'board',title:'테스트',layout:'LR',rev:27,created_at:'',updated_at:'',
  canvas:{grid:'none',color:'#4b5563'},theme:'signal',mode:'agentic'};
const source:Source={id:'project:AGENTS.md',label:'AGENTS.md',scope:'project',version:'sha256:12345'};
const rule:Rule={id:'step-1',line:3,source:source.id,text:'`npm test`를 실행한다.',kind:'command',key:'command:npm test',title:'검사'};
const call:Observation={kind:'call',at:'2026-12-14T00:00:00Z',key:rule.key,exact:true,label:'exec_command',callId:'call:1:0',evidence:{record:'function_call',line:1}};
const ok:Observation={...call,kind:'result',outcome:'success',evidence:{record:'function_call_output',line:2}};
const compare=(events:Observation[],target=rule)=>compareRule(target,events,'codex');

test('positive comparison requires a successful, exactly matching call within the same session evidence',()=>{
  assert.equal(compare([call,ok]).verdict,'일치');
  for(const events of [[],[call],[ok],[call,{...ok,outcome:'failure' as const}],[call,{...ok,callId:'other'}],
      [call,{...ok,at:'2026-12-13T00:00:00Z'}],[{...call,exact:undefined},ok],[call,{...ok,exact:undefined}]]){
    assert.equal(compare(events).verdict,'확인 불가');
  }
  assert.equal(compare([call,ok],{...rule,text:'배포 전에 `npm test`를 실행한다.'}).verdict,'확인 불가');
  assert.equal(compare([call,ok],{...rule,text:'Never run `npm test`.',kind:'condition'}).verdict,'확인 불가');
});
test('a prohibition needs an observed invocation, and evidence for another harness is excluded',()=>{
  const forbidden={...rule,text:'`npm test` 사용 금지'};
  assert.equal(compare([call],forbidden).verdict,'불일치');
  assert.equal(compare([{...call,exact:undefined}],forbidden).verdict,'확인 불가');
  assert.equal(compare([],forbidden).verdict,'확인 불가');
  const other=compare([call],{...rule,text:'[Claude Code] '+rule.text});
  assert.equal(other.verdict,'해당 없음');
  assert.deepEqual(other.evidence,[]);
});
test('related activities are not automatic evidence of compliance or violation',()=>{
  const reference={...rule,text:'MCP 사용 전 승인 확인',key:undefined};
  const mcp={...call,key:undefined,label:'mcp__example__save'};
  const result=compare([mcp],reference);
  assert.equal(result.evidence.length,1);
  assert.equal(result.verdict,'확인 불가');
  assert.equal(compare([mcp],{...reference,text:'Never use `mcp__example__save`.'}).verdict,'불일치');
  assert.equal(compare([mcp],{...reference,text:'Never use `mcp__example__send`.'}).verdict,'확인 불가');
  const wrapper={...call,label:'exec',key:undefined,mentions:['npm test']};
  const hint=compare([wrapper,{...wrapper,kind:'result',reportedExit:0}]);
  assert.equal(hint.verdict,'확인 불가');
  assert.equal(hint.evidence.length,2);
});
test('only adjacent numbered lines in the same section form a sequence',()=>{
  const a={...rule,ordinal:1,section:'검사'};
  const b={...rule,id:'step-2',line:4,ordinal:2,section:'검사'};
  assert.ok(follows(a,b));
  assert.ok(!follows(a,{...b,section:'별도'}));
  assert.ok(!follows(a,{...b,line:6}));
  assert.ok(!follows(a,{...b,ordinal:3}));
  const {doc,ordered}=ruleGraph(flow,'LR',source,[compare([call,ok],a),compare([],b)],true);
  assert.ok(ordered);
  assert.equal(doc.edges[1].target,'rule-step-2');
  assert.equal(doc.edges[1].style?.pattern,'dashed');
});
test('inspection is read-only and retains the original board palette, with no overlap in either direction',()=>{
  const rows=Array.from({length:5},(_,i)=>compare([call,ok],{...rule,id:'r'+i,line:i+2}));
  const original=structuredClone(flow);
  for(const layout of ['LR','TB'] as const){
    const {doc,items}=ruleGraph(flow,layout,source,rows,true);
    assert.deepEqual(flow,original);
    assert.equal(doc.flow.mode,'concept');
    assert.equal(doc.flow.canvas?.color,flow.canvas?.color);
    assert.equal(doc.flow.theme,flow.theme);
    assert.equal(items.size,doc.nodes.length+doc.edges.length);
    assert.equal(doc.nodes.length,11);
    const rects=[...boxes(displayDocument(doc)).values()];
    for(const [index,a] of rects.entries())for(const b of rects.slice(index+1))
      assert.ok(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y);
    const trace=ruleGraph(flow,layout,undefined,[],true,[call,ok]);
    assert.deepEqual(trace.doc.edges.map(e=>[e.source,e.target]),[[eventId(call),eventId(ok)]]);
    assert.equal(trace.items.get(eventId(ok))?.event,ok);
  }
});

test('A1 latest failure, unfinished rerun and later edits supersede historical success',()=>{
  const retry={...call,callId:'later',evidence:{record:'call',line:3}};
  const failed={...retry,kind:'result' as const,outcome:'failure' as const,evidence:{record:'result',line:4}};
  for(const event of [[retry,failed],[retry],[{...retry,key:'apply_patch',label:'apply_patch'}]]){
    assert.equal(compare([call,ok,...event]).verdict,'확인 불가');
  }
});

test('localized rule maps preserve comparisons, commands, document source references and graph identity',()=>{
  const comparison=compare([call,ok]);
  const snapshot=structuredClone(comparison);
  const file='~/記録/AGENTS.md';
  const note=file+'에서 후보 파일을 찾지 못했습니다.';
  const ko=ruleGraph(flow,'LR',source,[comparison],true);
  for(const locale of appLocales){
    const diagram=ruleGraph(flow,'LR',source,[comparison],true,undefined,locale);
    assert.deepEqual(diagram.doc.nodes.map(n=>n.id),ko.doc.nodes.map(n=>n.id));
    assert.deepEqual(diagram.doc.edges.map(e=>[e.id,e.source,e.target]),ko.doc.edges.map(e=>[e.id,e.source,e.target]));
    assert.equal(diagram.doc.nodes.find(n=>n.id==='status-'+rule.id)?.title,tr(locale,'일치'));
    assert.match(diagram.doc.nodes.find(n=>n.id==='rule-'+rule.id)!.title,/npm test/);
    assert.equal(diagram.items.get('rule-'+rule.id)?.comparison,comparison);
    assert.equal(eventName(call,locale),'npm test');
    assert.equal(eventName({...call,key:undefined,label:'mcp__fixture__save'},locale),'mcp__fixture__save');
    assert.equal(eventMention('Conductor route',locale),'Conductor route');
    assert.equal(eventResult({...ok,reportedExit:42},locale),tr(locale,'출력 내 종료 코드 {0}',42));
    assert.equal(ruleNote(note,locale),tr(locale,'{0}에서 후보 파일을 찾지 못했습니다.',file));
    assert.ok(ruleNote(note,locale).includes(file));
    for(const layout of ['LR','TB'] as const){
      const graph=ruleGraph(flow,layout,source,[comparison],true,undefined,locale);
      const rects=[...boxes(displayDocument(graph.doc)).values()];
      for(const [index,a] of rects.entries())for(const b of rects.slice(index+1))
        assert.ok(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y);
    }
  }
  assert.deepEqual(comparison,snapshot);
});

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {abilities,applyOps,lint,normalizeEdge,normalizeNode,runView,type Connections,type FlowDoc,type ItemHistory,type RoomState,type RunDetail,type ThreadMessage} from '@aflow/core';
import {DiscussionMessage,RoomPanel} from './Collaboration.tsx';
import {connectionRows,reachText} from './ConnectionCheck.tsx';
import {checkId,guideSteps,sampleSteps,topicId,writeId} from './guideSteps.ts';
import {Byline,Changes,fieldNames,madeBy,whatHappened} from './ItemStory.tsx';
import {neighbours,reach} from './lineage.ts';
import {modelName} from './modelChoice.ts';
import {undecided} from './work.ts';

const board=(nodes:[id:string,group?:string][],edges:[string,string][]):FlowDoc=>{
  const groups=new Set(nodes.flatMap(([,g])=>g?[g]:[]));
  return {flow:{id:'f',title:'보드',layout:'LR',rev:1,created_at:'',updated_at:'',mode:'concept',arrange:'free'},
    nodes:nodes.map(([id,group],order)=>normalizeNode({id,title:id,kind:groups.has(id)?'group':'draft',order,...(group&&{group})})),
    edges:edges.map(([source,target],i)=>normalizeEdge({id:'e'+i,source,target}))};
};
const ids=(list:{id:string}[])=>list.map(n=>n.id).sort();

test('앞뒤 노드는 그룹을 거친 선도 따라가고 그룹 안의 선은 바깥으로 세지 않는다',()=>{
  const doc=board([['start'],['g'],['a','g'],['b','g'],['end'],['last'],['alone']],[['start','g'],['a','b'],['g','end'],['end','last']]);
  assert.deepEqual(neighbours(doc,'b','before'),[{id:'a'},{id:'start',via:'g'}]);
  assert.deepEqual(neighbours(doc,'b','after'),[{id:'end',via:'g'}]);
  assert.deepEqual(ids(neighbours(doc,'g','before')),['start']);
  assert.deepEqual(ids(neighbours(doc,'g','after')),['end']);
  assert.deepEqual(reach(doc,'a','after').sort(),['b','end','last']);
  assert.deepEqual(reach(doc,'last','before').sort(),['end','g','start']);
  assert.deepEqual([neighbours(doc,'alone','before'),reach(doc,'alone','after')],[[],[]]);
});
test('앞뒤 노드는 되돌아오는 길과 그룹 안쪽 선에서도 끝난다',()=>{
  const loop=board([['a'],['b'],['c']],[['a','b'],['b','c'],['c','a']]);
  assert.deepEqual(reach(loop,'a','after').sort(),['b','c']);
  const inner=board([['x'],['g'],['a','g']],[['x','g'],['g','a']]);
  assert.deepEqual(neighbours(inner,'a','before'),[{id:'x',via:'g'}]);
});
test('노드 2,000개 보드에서도 이어진 노드를 바로 찾는다',()=>{
  const doc=board(Array.from({length:2000},(_,i)=>['n'+i]),Array.from({length:4500},(_,i)=>['n'+(i%1999),'n'+Math.min(1999,i%1999+1+i%7)]));
  const began=performance.now();
  assert.equal(reach(doc,'n0','after').length,1999);
  assert.ok(performance.now()-began<500,'오래 걸림');
});

test('이력은 사람이 읽는 말로 보여 주고 모르는 기록을 지어내지 않는다',()=>{
  assert.deepEqual(['나#ab12','%EB%82%98','codex','Claude#0a1b2c3d','anonymous','여름'].map(madeBy),['나','나','Codex 대화','Claude Code 대화','이름 없는 연결','여름']);
  assert.equal(fieldNames(['title','displayTitle','body','mystery']),'제목, 내용, 세부 설정');
  assert.equal(whatHappened({rev:1,actor:'나',ts:'',what:'changed',fields:['title'],title:'새 이름'}),'제목 바꿈 ‘새 이름’');
  const none:ItemHistory={entries:[],more:0,moves:3,partial:false},html=(h:ItemHistory)=>renderToStaticMarkup(createElement(Byline,{history:h}))+renderToStaticMarkup(createElement(Changes,{history:h}));
  assert.match(html(none),/만든 기록이 없습니다.*위치만 옮긴 기록 3번/s);
  assert.match(html({...none,partial:true}),/초대받기 전/);
});

const room:RoomState={enabled:true,local:true,locked:false,owner:true,self:{id:'owner',name:'소유자'},members:[{id:'owner',name:'소유자'}]};
const message:ThreadMessage={id:'m',author:'소유자',authorId:'owner',body:'@Codex 질문',created_at:'2026-12-24T00:00:00Z',agents:['Codex']};
const models={Codex:{model:'gpt-6.3-astra',effort:'high'},Claude:{model:'opus',effort:null},Grok:{model:'grok-4.7',effort:null}};
const show=(m:ThreadMessage)=>renderToStaticMarkup(createElement(DiscussionMessage,{message:m,room,models,ask:async()=>{}}));
test('답변을 요청하기 전과 받은 뒤에 모두 모델 이름이 보인다',()=>{
  assert.match(show(message),/Codex 답변 요청.*GPT‑6\.3 Astra · 높음/s);
  assert.match(show({...message,request:{agent:'Codex',status:'done',answer:'답',model:'gpt-6.1-terra',effort:null}}),/GPT‑6\.1 Terra.*응답 완료/s);
  assert.match(show({...message,request:{agent:'Claude',status:'done',answer:'답',model:'opus',effort:null,served:'claude-opus-5-6-20261101'}}),/Claude Opus 5\.6/);
  assert.match(show({...message,request:{agent:'Codex',status:'done',answer:'예전 답'}}),/모델 기록 없음/);
  assert.equal(modelName('claude-opus-5-6-20261101','claude'),'Claude Opus 5.6');
});

test('주인이 개인 보드에서 공유할 내용을 확인하고 공유를 시작한다',()=>{
  const none=async()=>assert.fail(),api={stopRoom:none,enableRoom:none,issueMember:none,revokeMember:none,sendChat:none,startSharing:none,endSharing:none};
  const panel=(state:RoomState)=>renderToStaticMarkup(createElement(RoomPanel,{api,flowId:'f',room:state,messages:[],refresh(){},older:async()=>{},more:false,ask:async()=>{}}));
  assert.match(panel(room),/다른 사람과 함께 쓰기.*초대 키를 받은 사람만.*공유할 내용을 확인했습니다.*type="submit"[^>]*disabled/s);
  assert.doesNotMatch(panel({...room,local:false,locked:true}),/다른 사람과 함께 쓰기/);
  assert.match(panel({...room,local:false,locked:true,enabled:false,paused:true}),/나눠 준 키는 모두 사라집니다.*개인 모드로 돌아가기/);
  assert.doesNotMatch(panel({...room,local:false,locked:true,enabled:false,owner:false}),/개인 모드로 돌아가기/);
  assert.doesNotMatch(panel({...room,owner:false}),/다른 사람과 함께 쓰기|type="password"/);
});

test('연결 점검은 필요한 다음 행동만 알려 준다',()=>{
  const ready={installed:true,signedIn:true,tools:'ready' as const};
  const c:Connections={codex:ready,claude:{...ready,signedIn:false,tools:'none'},grok:{installed:false,ready:false},proxy:{ready:true,models:13,grok:true,chosen:false},models:{codex:9,claude:4,grok:0}};
  const rows=Object.fromEntries(connectionRows(c).map(r=>[r.id,r]));
  assert.deepEqual([rows.codex.tone,rows.codex.next],['good',undefined]);
  assert.equal(rows.claude.next?.command,'PATH="$HOME/.local/bin:$PATH" claude auth login');
  assert.equal(rows.grok.tone,'off');
  assert.equal(rows.codex.state,'사용 가능 · 모델 9개');
  assert.equal(rows.proxy.state,'켜져 있음 · 쓰지 않음 · 모델 13개');
  assert.equal(connectionRows({...c,proxy:{...c.proxy,chosen:true}}).at(-1)!.state,'사용 중 · 모델 13개');
  assert.doesNotMatch(rows.grok.can,/OpenCodex/);
  assert.deepEqual([reachText(c.claude).add,reachText(c.codex).add,reachText({...ready,tools:'unknown'}).add],[true,undefined,undefined]);
  assert.deepEqual([reachText({...ready,tools:'none'},true).add,reachText({...ready,tools:'none'},true).byHand,reachText({...ready,tools:'key'},true).tone],[undefined,true,'todo']);
  assert.deepEqual([reachText({...ready,tools:'stale'}).remove,reachText({...ready,tools:'stale'}).add],[true,undefined]);
  assert.equal(connectionRows({...c,codex:{...ready,signedIn:null}})[0].state,'로그인 확인 못 함');
});

test('연습 보드의 예시 단계는 오류 없이 실행할 수 있고 모델을 부르지 않는다',()=>{
  const start=board([[topicId]],[]),doc=applyOps(start,sampleSteps(start));
  assert.deepEqual(sampleSteps(doc),[]);
  const cut=applyOps(doc,[{op:'node.delete',id:writeId}]),again=applyOps(cut,sampleSteps(cut));
  assert.deepEqual([again.nodes.length,again.edges.length],[doc.nodes.length,doc.edges.length],'지운 단계만 다시 넣는다');
  const view=runView(doc);
  assert.deepEqual(lint(view).issues.filter(i=>i.level==='error'),[]);
  const thought=board([[topicId],['idea']],[[topicId,'idea']]),mixed=applyOps(thought,sampleSteps(thought));
  assert.deepEqual(undecided(mixed,runView(mixed)),[],'적어 둔 생각이 실행을 막지 않는다');
  assert.ok(view.nodes.every(n=>!n.agent||n.agent==='manual'));
  const step=(id:string)=>guideSteps.find(s=>s.id===id)!,state={doc,threads:[],details:[] as RunDetail[]};
  assert.equal(step('add').done!({...state,doc:start}),false);
  assert.equal(step('add').done!(state),false);
  assert.equal(step('name').done!({...state,doc:applyOps(doc,[{op:'node.add',node:{id:'mine',title:' '}}])}),false);
  assert.equal(step('name').done!({...state,doc:applyOps(doc,[{op:'node.add',node:{id:'mine',title:'새 노드'}}])}),false,'비워 두면 붙는 이름');
  assert.equal(step('name').done!({...state,doc:applyOps(doc,[{op:'node.add',node:{id:'mine',title:'분위기'}}])}),true);
  assert.equal(step('compose').done!(state),true);
  const run=(write:string,check:string)=>({run:{status:'running'},snapshot:{nodes:view.nodes},steps:[{node_id:writeId,status:write},{node_id:checkId,status:check}]}) as unknown as RunDetail;
  assert.equal(step('run').done!({...state,details:[run('ready','ready')]}),false);
  assert.equal(step('run').done!({...state,details:[run('done','waiting_approval')]}),true);
  assert.equal(step('check').done!({...state,details:[run('done','waiting_approval')]}),false);
  assert.equal(step('check').done!({...state,details:[run('done','done')]}),true);
  assert.equal(step('sibling').done!({...state,doc:applyOps(doc,[{op:'node.add',node:{id:'mine',title:'분위기'}}])}),false);
  assert.equal(step('sibling').done!({...state,doc:applyOps(doc,[{op:'node.add',node:{id:'mine',title:'분위기'}},{op:'node.add',node:{id:'next',title:'책'}}])}),true);
  for(const a of abilities)assert.ok(!a.step||guideSteps.some(s=>s.id===a.step));
});

test('예시 단계는 앞에서 적은 생각에서 이어지고 이름 없는 빈 노드는 남기지 않는다',()=>{
  const start=board([[topicId],['mood'],['books'],['blank']],[[topicId,'mood'],[topicId,'books'],[topicId,'blank']]);
  Object.assign(start.nodes[3],{title:'새 노드', titleLiteral:false, parent:topicId});
  const doc=applyOps(start,sampleSteps(start)),lines=doc.edges.map(e=>e.source+' '+e.target);
  assert.ok(!doc.nodes.some(n=>n.id==='blank'));
  for(const from of ['mood','books'])assert.ok(lines.includes(from+' '+writeId),from);
  assert.deepEqual(reach(doc,topicId,'after').sort(),doc.nodes.map(n=>n.id).filter(id=>id!==topicId).sort(),'하나의 흐름으로 이어진다');
  const x=(id:string)=>doc.nodes.find(n=>n.id===id)!.x;
  assert.ok(x(topicId)<x('mood')&&x('mood')===x('books')&&x('mood')<x(writeId)&&x(writeId)<x(checkId),'왼쪽에서 오른쪽으로 읽힌다');
  const view=runView(doc);
  assert.deepEqual(lint(view).issues.filter(i=>i.level==='error'),[]);
  assert.deepEqual(undecided(doc,view),[]);
  // A blank node that something hangs on still belongs to the drawing.
  const kept=applyOps(start,[{op:'node.add',node:{id:'child',title:'아래'}},{op:'edge.add',edge:{id:'down',source:'blank',target:'child'}}]);
  assert.ok(applyOps(kept,sampleSteps(kept)).nodes.some(n=>n.id==='blank'));
});

test('이름 적기 안내는 Enter로 실제 생긴 일만 말한다',()=>{
  const step=(id:string)=>guideSteps.find(s=>s.id===id)!,says=(id:string,doc:FlowDoc)=>{const {body}=step(id);return typeof body==='function'?body(doc):body;};
  const alone=board([[topicId]],[]),one=board([[topicId],['분위기']],[[topicId,'분위기']]),two=applyOps(one,[{op:'node.add',node:{id:'blank',title:'새 노드'}}]);
  assert.equal(step('name').said!(one),'이름을 저장했습니다.');
  assert.match(step('name').said!(two),/이름 없는 노드가 하나 더/);
  assert.match(says('name',alone),/Tab/);
  assert.match(says('sibling',alone),/Tab/);
  assert.match(says('sibling',one),/‘분위기’ 노드를 누르고 \*\*Enter/);
  assert.match(says('sibling',two),/‘추천하는 책’을 적고 \*\*Shift\+Enter/);
  for(const s of guideSteps)for(const doc of [alone,one,two])assert.equal(says(s.id,doc).split('**').length%2,1,s.id);
});

test('연습 단계는 직접 적은 기본 이름과 출처를 알 수 없는 이전 노드를 보존한다', async () => {
  const { appLocales, tr } = await import('@aflow/core');
  const { insertNode } = await import('./diagram.ts');
  const { setAppLocale } = await import('./i18n.ts');
  try {
    for (const locale of appLocales) {
      setAppLocale(locale);
      const start = board([[topicId]], []);
      const added = insertNode(start, topicId, {x: 0, y: 0});
      const fresh = applyOps(start, added.ops);
      const title = tr(locale, '새 노드');
      assert.equal(fresh.nodes.find(n => n.id === added.id)?.title, title);
      assert.ok(!applyOps(fresh, sampleSteps(fresh)).nodes.some(n => n.id === added.id));
      for (const set of [{ title, titleLiteral: true }, { title }, { titleLiteral: null }, { role: '보존' }]) {
        const authored = applyOps(fresh, [{ op: 'node.update', id: added.id, set }]);
        const result = applyOps(authored, sampleSteps(authored));
        assert.equal(result.nodes.find(n => n.id === added.id)?.title, title);
        assert.ok(result.edges.some(e => e.target === added.id && e.source === topicId));
      }
    }
  } finally { setAppLocale('ko'); }
});

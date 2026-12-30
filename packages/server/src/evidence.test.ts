import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import WebSocket from 'ws';
import {candidate,decisionState,evidence,history,issueText,keyOf,quotation,reviewStatus,type Point,type ServerMsg} from '@aflow/core';
import {Store} from './store.ts';
import {Editing} from './editing.ts';
import {EvidenceLog,labState} from './evidence.ts';
import {seedSample} from './labSample.ts';
import {createApp} from './app.ts';

const order:Point={type:'node',id:'order'},gate:Point={type:'node',id:'test'};
function example(t:TestContext,id='quote',target=order){
  const dir=mkdtempSync(join(tmpdir(),'board-'));
  const db=new Store(':memory:');
  seedSample(db,dir);
  const edit=new Editing(db,Date.now,()=>{});
  const log=new EvidenceLog(db,edit,true);
  t.after(()=>{log.close();db.close();});
  const board=()=>labState(db,true).boards[id];
  function record(kind:string,value='',extra:Record<string,unknown>={}){
    const {rev,revision}=board();
    return log.record(id,'사람',{rev,revision,target,kind,value,reason:'가상 판단',...extra});
  }
  const status=()=>decisionState(history(board().entries,target),board().versions[keyOf(target)]);
  return {db,edit,log,record,status,board};
}

test('D1 D5 D7 price assumptions, defer, unrelated display edits and ABA changes',t=>{
  const {db,edit,record,status,board}=example(t);
  assert.equal(status(),'재확인');
  assert.equal(quotation(db.doc('quote')!).result,'B사가 30만 원 저렴');
  record('defer');
  assert.equal(status(),'보류');
  assert.equal(board().queue.length,1);
  const rev=board().rev,revision=board().revision;
  edit.edit('quote',[{op:'node.update',id:'price',set:{body:'운송비 미정'}}],'peer');
  assert.equal(quotation(db.doc('quote')!).a,null);
  assert.equal(quotation(db.doc('quote')!).result,'순위 미정');
  assert.throws(()=>record('approve','A사',{rev,revision}),/판본/);
  assert.throws(()=>record('approve','A사'),/비교 금액/);
  edit.edit('quote',[{op:'node.update',id:'price',set:{body:'운송비 포함'}}],'peer');
  assert.equal(status(),'재확인');
  assert.equal(quotation(db.doc('quote')!).result,'A사가 50만 원 저렴');
  record('approve','A사');
  assert.throws(()=>record('approve','A사'),/이미/);
  edit.edit('quote',[{op:'node.update',id:'price',set:{x:123,style:{bold:true}}},
    {op:'node.update',id:'memo',set:{title:'메모 이름'}},{op:'flow.update',set:{title:'새 표시 이름'}}],'peer');
  assert.equal(status(),'승인');
  assert.equal(board().queue.length,0);
  edit.edit('quote',[{op:'node.update',id:'price',set:{body:'운송비 별도 80만 원'}}],'peer');
  assert.equal(status(),'재확인');
});

test('D4 D9 a repeated reviewer, reassignment, reversal, retry and skip do not confer approval',t=>{
  const {edit,record,status,board}=example(t,'release',gate);
  const current=()=>board().entries.filter(e=>e.version===board().versions[keyOf(gate)]);
  const one={reviewer:'검토자 1'},two={reviewer:'검토자 2'};
  assert.equal(reviewStatus(current()).check?.value,'실패');
  assert.throws(()=>record('approve'),/검사/);
  edit.edit('release',[{op:'node.update',id:'build',set:{title:'판본 A',body:'검사 대상 A'}}],'peer');
  assert.equal(reviewStatus(current()).check,undefined);
  record('check');record('review','통과',one);record('review','통과',one);
  assert.equal(reviewStatus(current()).passed,1);
  assert.throws(()=>record('approve'),/검사/);
  assert.throws(()=>record('review','통과',{reviewer:'미상'}));
  record('review','통과',two);record('approve');
  record('review','배정',one);
  record('delivery','Claude',{session:'2',scope:'목록'});
  assert.equal(status(),'승인');
  record('review','반려',one);
  assert.equal(status(),'재확인');assert.equal(board().queue.length,1);
  assert.throws(()=>record('approve'),/검사/);
  record('review','통과',one);
  assert.equal(status(),'재확인');record('approve');
  record('skip','성공');assert.equal(status(),'재확인');
  assert.throws(()=>record('approve'),/검사/);
  record('exception','예외');assert.throws(()=>record('approve'),/검사/);
  record('check');assert.equal(status(),'재확인');
  assert.equal(reviewStatus(current()).passed,0);
  assert.ok(current().filter(e=>e.kind==='review').every(e=>e.actor==='사람'&&e.simulation&&e.reviewer));
  assert.equal(reviewStatus(current()).executionAllowed,false);
});

test('D2 D3 comment acceptance is distinct from execution and from a human decision',t=>{
  const {edit,board,status}=example(t);
  const thread=edit.createThread('quote','me',{target_type:'edge',target_id:'basis',body:'검토'});
  const proposed=edit.propose(thread.id,'agent',[{op:'node.update',id:'memo',set:{title:'승인됨'}},
    {op:'edge.update',id:'basis',set:{relation:'실행'}}],'두 항목');
  const p=proposed.proposal!.proposal_id;
  assert.throws(()=>edit.accept(thread.id,'me',p,[0,1]),/따로/);
  edit.accept(thread.id,'me',p,[0]);
  assert.equal(status(),'재확인');
  assert.equal(board().entries.filter(e=>e.kind==='approve').length,1);
  assert.equal(edit.doc('quote').edges[0].relation,'근거');
});

test('delivery provenance, deduplication and explicit adoption do not change the live rule',t=>{
  const {board,record,status}=example(t);
  const rows=board().entries;
  const independent=candidate(rows,issueText);
  assert.equal(independent.length,2);
  assert.ok(independent[0].receipt!.bytes>0);
  assert.equal(independent[1].receipt!.bytes,0);
  assert.equal(candidate([independent[0],independent[0]],issueText).length,1);
  assert.notEqual(independent[0].receipt!.edition,board().currentRule);
  assert.throws(()=>record('comment','Claude',{session:'2'}),/한 번/);
  record('delivery','Claude',{session:'2'});record('comment','Claude',{session:'2'});
  assert.equal(candidate(board().entries,issueText).length,2);
  for(const value of ['보류','채택','취소'])record('suggestion',value);
  assert.equal(board().currentRule,'지침 2판');assert.equal(status(),'재확인');
});

test('reference changes, permission simulation, explicit adoption, cancellation and deletion',t=>{
  const {log,record,edit,board}=example(t);
  const read=()=>log.source('quote','source','freight');
  const source=read();
  record('adopt','',{source});
  assert.equal(board().entries.at(-1)?.source?.title,'운송비 별도');
  edit.edit('source',[{op:'node.update',id:'freight',set:{title:'새 기준',body:'내부 본문'}}],'peer');
  assert.throws(()=>record('adopt','',{source}),/원본/);
  assert.ok(!JSON.stringify(board()).includes('내부 본문'));
  record('access','제한',{source});
  assert.throws(read,/접근 제한/);
  assert.throws(()=>record('adopt','',{source}),/접근 제한/);
  record('access','복구',{source});record('adopt','',{source:read()});record('undo','',{source});
  edit.edit('source',[{op:'node.delete',id:'freight'}],'peer');
  assert.throws(read,/원본 노드 삭제/);
});

test('D6 dependency cycles terminate without inferring dependency from a free line',t=>{
  const {edit,record,board}=example(t);
  edit.edit('quote',[{op:'edge.add',edge:{id:'cycle',source:'order',target:'price',relation:'의존'}},
    {op:'edge.add',edge:{id:'memoLink',source:'price',target:'memo',relation:'근거'}},
    {op:'edge.add',edge:{id:'loose',source:'spare',target:'order'}}],'peer');
  assert.ok(evidence(edit.doc('quote'),order).uncertain);
  const memo={type:'node',id:'memo'};
  record('approve','A사');record('approve','확인',{target:memo});
  edit.edit('quote',[{op:'node.update',id:'spare',set:{body:'변경'}}],'peer');
  assert.equal(board().queue.length,0);
  edit.edit('quote',[{op:'node.update',id:'price',set:{body:'운송비 포함'}}],'peer');
  assert.equal(board().queue.length,2);
  record('approve','A사');
  assert.deepEqual(board().queue.map(q=>q.target),[memo]);
});

test('actual loopback API, two sockets, late edge replies, reconnect and restart',async t=>{
  const dataDir=mkdtempSync(join(tmpdir(),'anthill-integration-'));
  const db=new Store(join(dataDir,'aflow.db'));seedSample(db,dataDir);db.close();
  const create=()=>createApp({listModels:async()=>[],dataDir,activityHome:dataDir,cwd:dataDir,projectDir:dataDir,humanToken:'sample',lab:true});
  let app=create(),origin=await app.listen(0);
  const sockets:WebSocket[]=[];
  t.after(async()=>{for(const s of sockets)s.terminate();await app.close();});
  async function connect(actor:string){
    const ws=new WebSocket(origin.replace('http:','ws:')+'/ws');
    sockets.push(ws);await once(ws,'open');
    ws.send(JSON.stringify({type:'hello',flow_id:'quote',actor}));
    const snapshot=await message(ws);
    assert.equal(snapshot.type,'snapshot');
    return {ws,doc:snapshot.doc};
  }
  async function message(ws:WebSocket){return JSON.parse(String((await once(ws,'message'))[0])) as ServerMsg;}
  const api=(path:string,body?:unknown,token='sample')=>fetch(origin+'/api'+path,{method:body?'POST':'GET',
    headers:{'x-human-token':token,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
  for(const path of ['/flows/quote/runs','/flows/quote/assistant','/projects/connect','/projects/folder','/runs/x/auto'])
    assert.equal((await api(path,{})).status,400,path);
  assert.equal((await api('/lab',undefined,'')).status,403);
  const a=await connect('first'),b=await connect('second');
  const first=message(a.ws),second=message(b.ws);
  const rename=(title:string)=>[{op:'node.update',id:'memo',set:{title}}];
  b.ws.send(JSON.stringify({type:'ops',client_seq:1,ops:rename('원격')}));
  assert.equal((await first).type,'ops');assert.equal((await second).type,'ops');
  a.ws.send(JSON.stringify({type:'ops',client_seq:2,ops:rename('로컬'),expectedTitles:[['memo','확인 메모']]}));
  assert.equal((await message(a.ws)).type,'ops_rejected');
  a.ws.close();await once(a.ws,'close');
  const reconnect=await connect('first');
  assert.equal(reconnect.doc.nodes.find(n=>n.id==='memo')?.title,'원격');
  const state=async()=>(await (await api('/lab')).json()).boards.quote;
  const {revision,rev}=await state();
  const approve={target:order,revision,rev,kind:'approve',value:'B사',reason:'운송비 반영'};
  const outcomes=await Promise.all([api('/lab/quote',approve),api('/lab/quote',approve)]);
  assert.deepEqual(outcomes.map(r=>r.status).sort(),[200,409]);
  for(const id of ['basis','compare']){
    const {revision,rev}=await state();
    const response=await api('/lab/quote',{kind:'ask',value:'Codex',session:'1',target:{type:'edge',id},rev,revision,reason:'가상 질문 '+id});
    assert.equal(response.status,200);
  }
  await api('/flows/quote/ops',{ops:[{op:'edge.delete',id:'compare'}]});
  await new Promise(resolve=>setTimeout(resolve,2600));
  const threads=(await (await api('/flows/quote/threads')).json()).threads;
  const fresh=threads.find((r:{target_id:string})=>r.target_id==='basis');
  const missing=threads.find((r:{target_id:string})=>r.target_id==='compare');
  assert.equal(missing.status,'orphaned');assert.match(missing.messages.at(-1).body,/보류/);
  assert.equal(fresh.messages.length,2);
  for(const s of sockets)s.terminate();
  await app.close();app=create();origin=await app.listen(0);
  assert.ok((await state()).entries.some((e: {reason:string})=>e.reason==='운송비 반영'));
  assert.ok((await state()).queue.length);
});
test('B11 delivery does not mark a seen question unread',t=>{
  const {record,board}=example(t);
  const key=board().queue[0].key;
  record('delivery','Codex',{session:'1',scope:'목록'});
  assert.equal(board().queue[0].key,key);
});
test('D10 only referenced titles can be adopted',t=>{
  const {record,log}=example(t);
  assert.throws(()=>record('adopt','',{source:log.source('quote','release','test')}),/참조/);
});

test('B6 revocation hides the source from existing sockets, reconnect, lists and new API reads',async t=>{
  const dataDir=mkdtempSync(join(tmpdir(),'access-'));
  const db=new Store(join(dataDir,'aflow.db'));seedSample(db,dataDir);db.close();
  const app=createApp({listModels:async()=>[],dataDir,activityHome:dataDir,projectDir:dataDir,cwd:dataDir,lab:true,humanToken:'lab'});
  const origin=await app.listen(0);
  const socket=()=>new WebSocket(origin.replace('http:','ws:')+'/ws');
  const ws=socket();
  t.after(async()=>{ws.terminate();await app.close();});
  const api=(p:string,body?:unknown)=>fetch(origin+'/api/'+p,{method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,headers:{'x-human-token':'lab','content-type':'application/json'}});
  const access=async(value:string)=>{
    const {revision,rev}=(await (await api('lab')).json()).boards.quote;
    const r=await api('lab/quote',{target:order,kind:'access',value,source:{flowId:'source',nodeId:'freight'},revision,rev});
    assert.equal(r.status,200);
  };
  const hello=JSON.stringify({type:'hello',actor:'tab',flow_id:'source'});
  await once(ws,'open');ws.send(hello);await once(ws,'message');
  const closing=once(ws,'close');
  await access('제한');
  assert.equal((await api('flows/source')).status,403);
  await closing;
  const other=socket();await once(other,'open');other.send(hello);
  assert.equal((await once(other,'close'))[0],1008);
  assert.equal((await api('flows/source/oplog?since=0')).status,403);
  assert.ok(!(await (await api('flows')).json()).flows.some((f:{id:string})=>f.id==='source'));
  assert.ok(!(await (await api('lab')).json()).boards.source);
  assert.ok(!(await (await api('projects')).text()).includes('물류 기준'));
  await access('복구');assert.equal((await api('flows/source')).status,200);
});

test('D13 D15 adopted source title and revocation invalidate decisions, unlike unrelated motion',t=>{
  const {record,log,edit,status,board}=example(t);
  const source=log.source('quote','source','freight');
  record('adopt','',{source});record('approve','B사');
  const version=board().versions[keyOf(order)];
  edit.edit('source',[{op:'node.update',id:'carrier',set:{x:80}}],'peer');
  assert.equal(status(),'승인');
  edit.edit('source',[{op:'node.update',id:'freight',set:{title:'운송비 미정'}}],'peer');
  assert.equal(status(),'재확인');
  assert.throws(()=>record('approve','B사',{version}),/판단 근거/);
  assert.throws(()=>record('approve','B사'),/채택/);
  record('adopt','',{source:log.source('quote','source','freight')});record('approve','B사');
  record('access','제한',{source});
  assert.equal(status(),'재확인');
  assert.throws(()=>record('approve','B사'),/채택/);
  record('access','복구',{source});
  assert.equal(status(),'재확인');
});
test('D14 verification and simulated reviewers belong to one visit only',t=>{
  const {record,board,edit}=example(t,'release',gate);
  edit.edit('release',[{op:'node.update',id:'build',set:{title:'판본 A',body:'검사 대상 A'}}],'peer');
  record('check');for(const reviewer of ['검토자 1','검토자 2'])record('review','통과',{reviewer});
  record('exception','예외');assert.throws(()=>record('approve'),/검사/);
  record('check');assert.throws(()=>record('approve'),/검사/);
  assert.equal(reviewStatus(board().entries).passed,0);
});
test('D3 runtime settings and deletion are opt-in proposal changes',async()=>{
  const {changesExecution}=await import('@aflow/core');
  assert.ok(changesExecution({op:'node.delete',id:'a'}));
  assert.ok(changesExecution({op:'node.add',node:{id:'a',kind:'draft',savedOutputConditions:{approval:[]}}}));
  for(const key of ['outcomes','savedOutputConditions','join','max_visits','model','skills','timeout_s','retry_max','output_schema','effort'])
    assert.ok(changesExecution({op:'node.update',id:'a',set:{[key]:null}}),key);
});
test('D11 D12 interrupted local review resumes exactly once and verifies the bound thread only',async t=>{
  const {record,db,edit,log,board}=example(t,'quote',{type:'edge',id:'basis'});
  const ask=record('ask','Claude',{session:'1',reason:'확인'});
  log.close();
  const restart=new EvidenceLog(db,edit,true);
  t.after(()=>restart.close());
  await new Promise(resolve=>setTimeout(resolve,2600));
  const thread=db.thread(ask.receipt!.thread!)!;
  assert.equal(thread.messages.length,2);
  assert.equal(thread.target_id,'basis');
  assert.equal(thread.proposal?.ops[0].op,'edge.update');
  const entry=board().entries.find(e=>e.id===ask.id)!;
  assert.equal(entry.receipt!.observed,true);
  assert.equal(entry.receipt!.verified,true);
});

test('B16 access can be recovered after the reference owner node disappears',t=>{
  const {record,edit,log}=example(t);
  const source=log.source('quote','source','freight');
  record('access','제한',{source});
  edit.edit('quote',[{op:'node.delete',id:'order'}],'peer');
  record('access','복구',{source});
  assert.equal(log.source('quote','source','freight').title,'운송비 별도');
});

test('P1 unchanged reads have no payload, source edits and access revoke the validator',async t=>{
  const dataDir=mkdtempSync(join(tmpdir(),'validator-'));
  const db=new Store(join(dataDir,'aflow.db'));seedSample(db,dataDir);db.close();
  const app=createApp({listModels:async()=>[],dataDir,activityHome:dataDir,projectDir:dataDir,cwd:dataDir,lab:true,humanToken:'lab'});
  t.after(()=>app.close());
  const url=(await app.listen(0))+'/api';
  const api=(path:string,tag='',body?:unknown,token='lab')=>fetch(url+path,{method:body?'POST':'GET',
    headers:{'x-human-token':token,'if-none-match':tag,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
  const first=await api('/lab');
  const tag=first.headers.get('etag')!;
  assert.ok(tag);
  const unchanged=await api('/lab',tag);
  assert.equal(unchanged.status,304);assert.equal((await unchanged.text()).length,0);
  const localized=(match:string)=>fetch(url+'/lab',{headers:{'x-human-token':'lab','if-none-match':match,'x-anthill-locale':'fr'}});
  const translated=await localized(tag);
  assert.equal(translated.status,200);
  assert.match(translated.headers.get('vary')??'',/x-anthill-locale/i);
  assert.notEqual(translated.headers.get('etag'),tag);
  assert.equal((await localized(translated.headers.get('etag')!)).status,304);
  assert.equal((await translated.json()).boards.quote.rev,(await first.clone().json()).boards.quote.rev);
  assert.equal((await api('/lab',tag,undefined,'wrong')).status,403);
  const {revision,rev}=(await first.json()).boards.quote;
  await api('/flows/source/ops','',{ops:[{op:'node.update',id:'freight',set:{title:'새 견적'}}]});
  const second=await api('/lab',tag);
  assert.equal(second.status,200);assert.notEqual(second.headers.get('etag'),tag);
  await api('/lab/quote','',{kind:'access',target:order,value:'제한',source:{flowId:'source',nodeId:'freight'},rev,revision});
  const third=await api('/lab',second.headers.get('etag')!);
  assert.equal(third.status,200);assert.equal((await third.json()).boards.source,undefined);
});

test('D17 a delayed response cannot veto another target decision already being drafted',async t=>{
  const {record,board,status}=example(t);
  record('ask','Codex',{target:{type:'edge',id:'basis'},session:'1'});
  const {revision,rev}=board();
  await new Promise(resolve=>setTimeout(resolve,2600));
  assert.equal(board().entries.at(-1)?.receipt?.verified,true);
  record('approve','B사',{revision,rev});
  assert.equal(status(),'승인');
  assert.throws(()=>record('approve','A사',{revision,rev}),/판본/);
});

test('B19 permit A/B labels without disclosing file paths or credentials',async()=>{
  const {sourceTitle}=await import('@aflow/core');
  assert.equal(sourceTitle('A/B 검사'),'A/B 검사');
  for(const label of ['a/b.md','work/private','/Users/name','a/b/c','A/B/경로','token=hidden'])assert.equal(sourceTitle(label),'제목 숨김');
});

async function production(t:TestContext,prepare?:(db:Store)=>void){
  const dataDir=mkdtempSync(join(tmpdir(),'decisions-'));
  const db=new Store(join(dataDir,'aflow.db'));
  const {normalizeNode,normalizeEdge,appendIdeaSource}=await import('@aflow/core');
  const time=new Date().toISOString();
  const note=(id:string,title:string,body='')=>normalizeNode({id,title,body,kind:'draft'});
  for(const id of ['quote','release','source']){
    db.saveDoc({
      flow:{id,title:id,rev:0,mode:'concept',layout:'LR',created_at:time,updated_at:time},
      nodes:id==='quote'?[note('price','판단 근거','첫 판'),note('order','다음 일정',appendIdeaSource('',{
        flowId:'source',nodeId:'ref',title:'기준',rev:0}))]:
        id==='release'?[note('test','일반 질문')]:[note('ref','기준','원본 비공개 본문')],
      edges:id==='quote'?[normalizeEdge({id:'basis',source:'price',target:'order',relation:'근거'})]:[],
    });
  }
  prepare?.(db);
  db.close();
  const create=()=>createApp({listModels:async()=>[],dataDir,activityHome:dataDir,cwd:dataDir,projectDir:dataDir,humanToken:'person',assistantAgent:'manual'});
  let app=create(),origin=await app.listen(0,'127.0.0.1');
  t.after(()=>app.close());
  const api=(path:string,body?:unknown,token='person',tag='')=>fetch(origin+'/api'+path,{
    method:body?'POST':'GET',headers:{'x-human-token':token,'x-actor':encodeURIComponent('사용자'),'if-none-match':tag,
      'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
  const state=async()=>{
    const response=await api('/lab');
    assert.equal(response.status,200);
    return await response.json() as import('@aflow/core').LabState;
  };
  const event=async(kind:string,extra:Record<string,unknown>={},id='quote',target=order)=>{
    const {rev,revision,versions}=(await state()).boards[id];
    return api('/lab/'+id,{kind,rev,revision,target,version:versions[keyOf(target)],reason:'진행할까요?',...extra});
  };
  const restart=async()=>{await app.close();app=create();origin=await app.listen(0,'127.0.0.1');};
  return {api,state,event,restart,dataDir};
}

test('production requires human auth before reading, validating caches or writing and refuses simulated events',async t=>{
  const {api,state,event}=await production(t);
  const first=await api('/lab');
  assert.equal(first.status,200);
  const tag=first.headers.get('etag')!;
  assert.ok(tag);
  assert.equal((await api('/lab',undefined,'person',tag)).status,304);
  assert.equal((await api('/lab',undefined,'local-sample-4957',tag)).status,403);
  assert.equal((await api('/lab/quote?flowId=source&nodeId=ref',undefined,'')).status,403);
  assert.equal((await api('/lab/quote',{kind:'approve'},'')).status,403);
  for(const kind of ['ask','check','review','exception','skip','rule','delivery','comment','suggestion','access','unknown'])
    assert.equal((await event(kind,{value:'Codex',session:'1'},'release',gate)).status,400,kind);
  assert.equal((await event('approve',{simulation:true})).status,400);
  const initial=await state();
  assert.deepEqual(initial.queue,[]);
  assert.equal(initial.boards.quote.currentRule,'');
  assert.ok(Object.values(initial.boards).every(b=>!b.entries.length&&!b.revision&&!b.restricted.length));
  assert.deepEqual((await (await api('/flows/release/threads')).json()).threads,[]);
});

test('production maps ordinary questions, deferral, decisions and changed evidence independently of sample ids',async t=>{
  const {api,state,event,restart}=await production(t);
  const req=await event('request');
  assert.equal(req.status,200);
  const row=await req.json();
  assert.equal(row.actor,'사용자');
  assert.match(row.summary,/다음 일정/);
  assert.doesNotMatch(row.summary,/운송비|A사|B사|원본 비공개 본문/);
  const question=(await state()).queue[0];
  assert.deepEqual(question.target,order);
  assert.equal(question.label,'진행할까요?');
  assert.equal(question.status,'승인 요청');
  assert.equal((await event('defer')).status,200);
  assert.equal((await state()).queue[0].status,'보류');
  assert.equal((await event('approve',{revision:0})).status,409);
  assert.equal((await event('approve')).status,200);
  assert.equal((await event('approve')).status,409);
  const decision=await event('approve',{},'release',gate);
  assert.equal(decision.status,200);
  assert.equal((await decision.json()).simulation,undefined);
  assert.deepEqual((await state()).queue,[]);
  assert.deepEqual((await (await api('/flows/release/runs')).json()).runs,[]);
  assert.deepEqual((await (await api('/flows/quote/assistant')).json()).messages,[]);
  await restart();
  assert.equal((await state()).boards.quote.revision,3);
  const change=(set:object)=>api('/flows/quote/ops',{ops:[{op:'node.update',id:'price',set}]});
  assert.equal((await change({x:150})).status,200);
  assert.deepEqual((await state()).queue,[]);
  assert.equal((await change({body:'둘째 판'})).status,200);
  const changed=(await state()).queue[0];
  assert.equal(changed.status,'재확인');
  assert.deepEqual(changed.cause,{id:'price',title:'판단 근거'});
  assert.notEqual(changed.key,question.key);
});

test('production maps a title-only source and requires fresh adoption or undo after a title change',async t=>{
  const {api,event,state}=await production(t);
  const source=await (await api('/lab/quote?flowId=source&nodeId=ref')).json();
  assert.deepEqual(source,{flowId:'source',nodeId:'ref',rev:0,title:'기준'});
  assert.equal((await event('adopt',{source})).status,200);
  assert.equal((await event('approve')).status,200);
  const version=(await state()).boards.quote.versions['node:order'];
  assert.equal((await api('/flows/source/ops',{ops:[{op:'node.update',id:'ref',set:{title:'새 기준'}}]})).status,200);
  assert.equal((await state()).queue[0].status,'재확인');
  assert.equal((await event('adopt',{source})).status,409);
  assert.equal((await event('approve')).status,409);
  assert.equal((await event('undo',{source,version})).status,409);
  assert.equal((await event('undo',{source})).status,200);
  assert.equal((await event('approve')).status,200);
  assert.doesNotMatch(JSON.stringify(await state()),/원본 비공개 본문/);
});

test('production does not import or resume a previously seeded lab ledger',async t=>{
  const {state,api}=await production(t,db=>{
    const edit=new Editing(db,Date.now,()=>{});
    const log=new EvidenceLog(db,edit,true);
    log.record('quote','가상 담당자',{rev:0,revision:0,target:order,kind:'ask',value:'Codex',session:'1',reason:'실험 요청'});
    log.close();
  });
  assert.deepEqual((await state()).boards.quote.entries,[]);
  await new Promise(resolve=>setTimeout(resolve,2500));
  const threads=(await (await api('/flows/quote/threads')).json()).threads;
  assert.equal(threads[0].messages.length,1);
});

test('production assistant accepts a validated point without injecting node contents or starting an automatic agent',async t=>{
  const {api}=await production(t);
  const send=(target:unknown)=>api('/flows/quote/assistant',{target,body:'질문',intent:'chat',agent:'manual'});
  assert.equal((await send({type:'edge',id:'missing'})).status,409);
  assert.equal((await send({type:'edge',id:'basis',rev:1})).status,409);
  const response=await send({type:'edge',id:'basis'});
  assert.equal(response.status,200);
  const {messages}=await response.json();
  assert.equal(messages[0].body,'질문');
  assert.equal(messages[0].focus.id,'basis');
  assert.equal(messages[0].focus.flow_id,'quote');
  assert.equal(messages[0].focus.rev,0);
  assert.deepEqual(messages[0].focus,messages[1].focus);
  assert.doesNotMatch(messages[0].body,/판단 근거|첫 판|원본 비공개 본문/);
  assert.equal(messages[1].agent,'manual');
});

test('production maps starter choices through both flow creation routes only on explicit selection',async t=>{
  const {api,dataDir}=await production(t);
  const board={title:'새 주제',mode:'concept',starter:'topic'};
  const plain=await (await api('/flows',{title:'빈 보드',mode:'concept'})).json();
  assert.deepEqual(plain.doc.nodes.map((n:{title:string})=>n.title),['주제']);
  const direct=await (await api('/flows',board)).json();
  assert.equal(direct.doc.nodes.length,1);
  assert.equal(direct.doc.nodes[0].title,'새 주제');
  assert.equal((await api('/projects/connect',{path:dataDir})).status,200);
  const linked=await (await api('/projects/connect',{path:dataDir,board})).json();
  const result=await (await api('/flows/'+linked.flow.id)).json();
  assert.equal(result.doc.nodes.length,1);
  assert.equal(result.doc.nodes[0].title,'새 주제');
  assert.equal((await api('/flows',{...board,starter:'unknown'})).status,400);
});

test('production summaries and queue causes do not retain sensitive labels, pasted paths or credentials',async t=>{
  const {api,event,state}=await production(t);
  assert.equal((await api('/flows/quote/ops',{ops:[{op:'node.update',id:'price',set:{body:'token=synthetic_secret'}}]})).status,200);
  const decision=await event('approve');
  assert.equal(decision.status,200);
  assert.doesNotMatch(await decision.text(),/synthetic_secret/);
  assert.equal((await api('/flows/quote/ops',{ops:[{op:'node.update',id:'price',set:{title:'/fake/private/path'}}]})).status,200);
  const current=await state();
  assert.equal(current.queue[0].status,'재확인');
  assert.doesNotMatch(JSON.stringify(current),/fake\/private|synthetic_secret/);
});

test('production decisions on a dependent edge follow adopted titles and do not revive after undo',async t=>{
  const {api,event,state}=await production(t);
  const edge:Point={type:'edge',id:'basis'};
  const approve=()=>event('approve',{},'quote',edge);
  const source=await (await api('/lab/quote?flowId=source&nodeId=ref')).json();
  assert.equal((await approve()).status,200);
  assert.equal((await event('adopt',{source})).status,200);
  assert.equal((await state()).queue[0]?.status,'재확인');
  assert.equal((await event('undo',{source})).status,200);
  assert.equal((await state()).queue[0]?.status,'재확인');
  assert.equal((await event('adopt',{source})).status,200);
  assert.equal((await approve()).status,200);
  assert.equal((await api('/flows/source/ops',{ops:[{op:'node.update',id:'ref',set:{title:'다른 조건'}}]})).status,200);
  assert.equal((await state()).queue[0]?.status,'재확인');
  assert.equal((await approve()).status,409);
});

test('lab decisions stay stale after a temporary incoming dependency disappears or moves away',t=>{
  const {edit,status,record}=example(t);
  record('approve','B사');
  const edge={id:'extra',source:'memo',target:'order',relation:'근거'} as const;
  edit.edit('quote',[{op:'edge.add',edge}],'peer');
  assert.equal(status(),'재확인');
  edit.edit('quote',[{op:'edge.delete',id:edge.id}],'peer');
  assert.equal(status(),'재확인');
  record('approve','B사');
  edit.edit('quote',[{op:'edge.add',edge:{...edge,target:'spare'}}],'peer');
  assert.equal(status(),'승인');
  for(const target of ['price','spare']){
    edit.edit('quote',[{op:'edge.update',id:edge.id,set:{target}}],'peer');
    assert.equal(status(),'재확인');
  }
  record('approve','B사');
  assert.equal(status(),'승인');
});

test('production preserves cosmetic and reference edits but remembers temporary evidence across restart',async t=>{
  const {api,event,state,restart}=await production(t);
  const edit=async(...ops:object[])=>assert.equal((await api('/flows/quote/ops',{ops})).status,200);
  const edge={id:'extra',source:'price',target:'order',relation:'참고'};
  const update=(relation:string)=>({op:'edge.update',id:edge.id,set:{relation}});
  assert.equal((await event('approve')).status,200);
  await edit({op:'edge.add',edge},update('자유'),update('참고'),{op:'edge.update',id:'basis',set:{style:{width:3}}});
  assert.deepEqual((await state()).queue,[]);
  await edit(update('의존'));
  await edit(update('참고'));
  await restart();
  assert.equal((await state()).queue[0]?.status,'재확인');
  assert.equal((await event('approve')).status,200);
  await edit({op:'edge.delete',id:edge.id});
  assert.deepEqual((await state()).queue,[]);
  await edit({op:'edge.add',edge:{...edge,relation:'조건'}},{op:'edge.delete',id:edge.id});
  assert.equal((await state()).queue[0]?.status,'재확인');
});

test('production keeps an initial reference promoted to evidence then deleted from reviving approval',async t=>{
  const {api,event,state}=await production(t,db=>{
    const doc=db.doc('quote')!;
    doc.edges[0].relation='참고';
    db.saveDoc(doc);
  });
  assert.equal((await event('approve')).status,200);
  for(const op of [{op:'edge.update',id:'basis',set:{relation:'근거'}},{op:'edge.delete',id:'basis'}])
    assert.equal((await api('/flows/quote/ops',{ops:[op]})).status,200);
  assert.equal((await state()).queue[0]?.status,'재확인');
});

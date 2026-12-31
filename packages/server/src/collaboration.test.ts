import { confirmedFetch, fakeTouch } from './confirm.fixture.ts';
import { seed } from './seed.fixture.ts';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import WebSocket from 'ws';
import { createApp } from './app.ts';
import { Editing } from './editing.ts';
import type { RoomModel } from './room-model.ts';

const owner = 'owner-test';
const room = '/flows/f_sample/room';
async function fixture(t: TestContext, roomModel: RoomModel = async () => ({status:'offline'})) {
  const dataDir = mkdtempSync(join(tmpdir(), 'anthill-room-'));
  seed(dataDir);
  const start = () => createApp({ touch: fakeTouch,listModels:async()=>[], dataDir, projectDir:dataDir, cwd:dataDir, activityHome:dataDir, humanToken:owner, roomModel,
    brainstormGenerator:async()=>({reply:'비공개 모델 답변',understanding:'요약',ideas:[],
      outline:{title:'공유 주제',parts:[{title:'공유 단계',quote:'PRIVATE_STEP_01',parent:-1,mark:'none',comment:''}]}}) });
  let app = start(), base = await app.listen(0,'127.0.0.1');
  t.after(() => app.close());
  async function api(path:string, token = owner, body?:unknown, status = 200, method = body ? 'POST' : 'GET') {
    const res = await confirmedFetch(base+'/api'+path, {method, headers:{'x-human-token':token,'x-actor':'spoof','content-type':'application/json'},body:JSON.stringify(body)});
    assert.equal(res.status,status,method+' '+path+' '+res.status);
    return await res.json() as any;
  }
  async function socket(token:string, flow_id='f_sample', denied=false, observer=false) {
    const ws = new WebSocket(base.replace('http','ws')+'/ws');
    await once(ws,'open');
    const received = once(ws,denied?'close':'message',{signal:AbortSignal.timeout(2000)});
    if(denied)ws.on('message',()=>assert.fail('unauthorized snapshot'));
    ws.send(JSON.stringify({type:'hello',actor:'spoof',flow_id,token,observer}));
    const [data]=await received;
    if(denied) assert.equal(data,1008);
    else assert.equal(JSON.parse(data.toString()).type,'snapshot');
    return ws;
  }
  async function enable(){
    assert.equal((await api(room,owner,{})).enabled,true);
    const a=await api(room+'/members',owner,{name:'봄'});
    const b=await api(room+'/members',owner,{name:'여름'});
    return {a:a.token as string,b:b.token as string};
  }
  return {api,socket,enable,dataDir,origin:()=>base,restart:async()=>{await app.close();app=start();base=await app.listen(0,'127.0.0.1');}};
}

test('opt-in closes legacy access, isolates HTTP, observer and revoked sessions',async t=>{
  const {api,socket,enable,restart,dataDir}=await fixture(t);
  const old=await socket('');
  const other=(await api('/flows','',{title:'private'})).doc.flow.id;
  const thread=(await api('/flows/'+other+'/threads','',{target_type:'flow',body:'private'})).thread.id;
  await api(room,'',{},403);
  await api(room+'/members',owner,{name:'봄'},409);
  const closed=once(old,'close');
  const {a,b}=await enable();
  assert.equal((await closed)[0],1008);
  for(const key of ['', 'unknown',a]){
    await api('/flows/'+other,key,undefined,403);
    await api('/threads/'+thread+'/messages',key,{body:'x'},403);
    await api('/quick-edit',key,{project:'x',flow_id:other},403);
    await api('/node-add',key,{flow_id:other},403);
    await api('/project-board',key,{cwd:'x'},403);
    for(const p of ['/assistant/pending','/presence','/settings','/runs/unknown','/projects','/lab','/flows/f_sample/assistant'])
      await api(p,key,undefined,403);
    await socket(key,other,true,true);
    await api(room+'/members',key,{name:'가을'},403);
  }
  await socket('','f_sample',true);
  await api('/flows','',undefined,403);
  await api(room+'/members',owner,{name:'Codex'},400);
  await api(room+'/members',owner,{name:'봄'},409);
  assert.deepEqual((await api('/flows',a)).flows.map((f:any)=>f.id),['f_sample']);
  const state=await api(room,a);
  assert.equal(state.self.name,'봄');
  assert.equal(JSON.stringify(state).includes(a),false);
  assert.equal(JSON.stringify(await api('/settings')).includes(a),false);
  assert.equal(readFileSync(join(dataDir,'aflow.db')).includes(a),false);
  const active=await socket(a), observer=await socket(a,'f_sample',false,true);
  const disconnected=[active,observer].map(ws=>once(ws,'close'));
  const path=room+'/members/'+state.self.id;
  await api(path,b,undefined,403,'DELETE');
  await api(path,owner,undefined,200,'DELETE');
  for(const event of await Promise.all(disconnected))assert.equal(event[0],1008);
  await socket(a,'f_sample',true);
  await api(room,a,undefined,403);
  await restart();
  await api(room,a,undefined,403);
  assert.equal((await api(room,b)).self.name,'여름');
});

test('two editors use server identities and conflict protection on both transports',async t=>{
  const {api,socket,enable}=await fixture(t);
  const {a,b}=await enable();
  const one=await socket(a),two=await socket(b);
  const flow='/flows/f_sample';
  const {doc}=await api(flow,a);
  const x=doc.nodes[0],y=doc.nodes.at(-1);
  const ops=(id:string,title:string)=>[{op:'node.update',id,set:{title}}];
  const next=async(ws:WebSocket)=>JSON.parse((await once(ws,'message',{signal:AbortSignal.timeout(2000)}))[0].toString());
  const seen=next(two);
  one.send(JSON.stringify({type:'ops',ops:ops(x.id,'first'),client_seq:1,require_rev:doc.flow.rev,actor:'fake'}));
  const edit=await seen;
  assert.match(edit.actor,/^봄#/);
  const rejected=next(two);
  two.send(JSON.stringify({type:'ops',ops:ops(x.id,'stale'),client_seq:2,require_rev:doc.flow.rev}));
  assert.equal((await rejected).type,'ops_rejected');
  await api(flow+'/ops',b,{ops:ops(x.id,'stale'),base_rev:doc.flow.rev},409);
  await api(flow+'/ops',b,{ops:ops(y.id,'second'),base_rev:edit.rev});
  assert.equal((await api(flow+'/oplog',a)).entries.at(-1).actor,'여름');
  const saved=(await api(flow,a)).doc.nodes;
  assert.deepEqual([saved[0].title,saved.at(-1).title],['first','second']);
  await api(flow+'/ops',b,{ops:[{op:'node.update',id:x.id,set:{run:['noop']}}]},403);
  await api(flow+'/ops',b,{ops:[{op:'node.update',id:x.id,set:{answer:'바꾼 입력'}}]},403);
  const current=(await api(flow,a)).doc;
  const block=next(two);
  two.send(JSON.stringify({type:'ops',ops:ops(x.id,'no revision'),client_seq:3}));
  assert.equal((await block).type,'ops_rejected');
  for(const command of [{op:'node.delete',id:x.id},{op:'edge.update',id:current.edges[0].id,set:{when:'ok'}},
    {op:'node.update',id:x.id,set:{join:'any'}}])
    await api(flow+'/ops',a,{base_rev:current.flow.rev,ops:[command]},403);
  await api('/quick-edit',a,{flow_id:'f_sample',target:'check_contact',base_rev:current.flow.rev,rename:'blocked'},403);
  await api(flow+'/ops',a,{base_rev:current.flow.rev,ops:ops('check_contact','blocked')},403);
  await api('/node-add',a,{flow_id:'f_sample',anchor:x.id,base_rev:current.flow.rev,title:'blocked'},403);
  assert.equal((await api(flow,b)).doc.flow.rev,current.flow.rev);
  await api(flow+'/runs',a,{},403);
  await api(flow,b,undefined,403,'DELETE');
  await api(flow,b,undefined,403,'DELETE');
});

test('realtime stale edits explain the revision conflict in the editor’s language', async t => {
  const {api, socket, enable} = await fixture(t);
  const {a} = await enable();
  const ws = await socket(a);
  const flow = '/flows/f_sample';
  const {doc} = await api(flow, a);
  const id = doc.nodes[0].id;
  const title = '보류';
  const ops = [{op:'node.update', id, set:{title}}];
  const cases = [
    ['ko', '보드가 변경됐습니다. 최신 내용을 확인한 뒤 다시 시도하세요.'],
    ['en', 'The board changed. Review the latest version and try again.'],
    ['ja', 'ボードが更新されました。最新版を確認してからやり直してください。'],
    ['zh-Hans', '看板已更改。请查看最新版本后重试。'],
    ['zh-Hant', '看板已變更。請查看最新版本後再試一次。'],
    ['es', 'El tablero cambió. Revisa la última versión y vuelve a intentarlo.'],
    ['fr', 'Le tableau a changé. Vérifiez la dernière version, puis réessayez.'],
  ];
  const send = async (message: unknown) => {
    const received = once(ws, 'message', {signal:AbortSignal.timeout(2000)});
    ws.send(JSON.stringify(message));
    return JSON.parse((await received)[0].toString());
  };

  for (const [client_seq, [locale, error]] of cases.entries()) {
    const rejected = await send({type:'ops', client_seq, locale, ops, require_rev:doc.flow.rev - 1});
    assert.deepEqual(rejected, {type:'ops_rejected', client_seq, error}, locale);
  }
  assert.equal((await api(flow, a)).doc.flow.rev, doc.flow.rev);
  const ack = await send({type:'ops', client_seq:cases.length, locale:'fr', ops, require_rev:doc.flow.rev});
  assert.equal(ack.rev, doc.flow.rev + 1);
  assert.equal(ack.ops[0].set.title, title);
  assert.equal((await api(flow, a)).doc.nodes.find((node: {id:string}) => node.id === id).title, title);
});

test('realtime owner edits report overlapping fields and preserve the saved edit', async t => {
  const {api, socket} = await fixture(t);
  const ws = await socket(owner);
  const flow = '/flows/f_sample';
  const {doc} = await api(flow);
  const id = doc.nodes[0].id;
  const changed = once(ws, 'message', {signal:AbortSignal.timeout(2000)});
  await api(flow + '/ops', owner, {ops:[{op:'node.update', id, set:{title:'보류'}}]});
  await changed;
  const received = once(ws, 'message', {signal:AbortSignal.timeout(2000)});
  ws.send(JSON.stringify({type:'ops', client_seq:1, locale:'en', base_rev:doc.flow.rev,
    ops:[{op:'node.update', id, set:{title:'초안'}}]}));
  assert.deepEqual(JSON.parse((await received)[0].toString()), {
    type:'ops_rejected', client_seq:1,
    error:'The same field changed in another window. Compare the saved value with your draft.',
  });
  const {doc: current} = await api(flow);
  assert.equal(current.flow.rev, doc.flow.rev + 1);
  assert.equal(current.nodes[0].title, '보류');
});

test('realtime edit rejection preserves arbitrary error text that matches a translation key', async t => {
  const {api, socket, enable} = await fixture(t);
  const {a} = await enable();
  const ws = await socket(a);
  const {doc} = await api('/flows/f_sample', a);
  const original = '보류';
  t.mock.method(Editing.prototype, 'edit', () => { throw new Error(original); }, {times: 1});
  const received = once(ws, 'message', {signal:AbortSignal.timeout(2000)});
  ws.send(JSON.stringify({type:'ops', client_seq:1, locale:'en', require_rev:doc.flow.rev,
    ops:[{op:'node.update', id:doc.nodes[0].id, set:{title:original}}]}));
  assert.deepEqual(JSON.parse((await received)[0].toString()), {type:'ops_rejected', client_seq:1, error:original});
});

test('mentions persist, resolve to member IDs and only an owner can request one reply per message', async t=>{
  const inputs:Parameters<RoomModel>[1][]=[];
  let finish!:(answer:Awaited<ReturnType<RoomModel>>)=>void;
  const {api,enable,restart,socket}=await fixture(t,async (_,input)=>{
    inputs.push(input);
    return new Promise(resolve=>{finish=resolve;});
  });
  const {a,b}=await enable();
  const bob=await api(room,b);
  const ws=await socket(b);
  const chat=room+'/chat',ask=room+'/ask';
  const next=async()=>JSON.parse((await once(ws,'message',{signal:AbortSignal.timeout(2000)}))[0].toString());
  const live=next();
  const {message}=await api(chat,a,{body:'@여름 @여름 @여름날 @Codex hello@Claude',authorId:'owner',request:{status:'done'}});
  assert.deepEqual((await live).message,message);
  assert.equal(message.author,'봄');
  assert.deepEqual(message.mentions,[bob.self.id]);
  assert.deepEqual(message.agents,['Codex']);
  assert.equal(message.request,undefined);
  assert.equal(inputs.length,0);
  const req={messageId:message.id,agent:'Codex'};
  await api(ask,b,req,403);
  await api(ask,owner,{...req,agent:'Claude'},400);
  const pending=next();
  await api(ask,owner,req);
  assert.equal((await pending).message.request.status,'pending');
  await api(ask,owner,req,409);
  const answer=next();
  finish({status:'done',answer:'@Claude 다음 차례'});
  assert.equal((await answer).message.request.status,'done');
  await api(ask,owner,req,409);
  assert.equal(inputs.length,1);
  assert.equal(inputs[0].question,message.body);
  assert.ok(!JSON.stringify(inputs).includes(a));
  const follow=(await api(chat,b,{body:'@Claude 앞 답변 검토'})).message;
  await api(ask,owner,{messageId:follow.id,agent:'Claude'});
  assert.deepEqual(inputs[1].history.map(m=>m.author),['봄','Codex']);
  finish({status:'offline'});
  const {doc}=await api('/flows/f_sample',a);
  for(const [target_type,target_id] of [['node',doc.nodes[0].id],['edge',doc.edges[0].id],['flow',null]]){
    const thread=(await api('/flows/f_sample/threads',b,{target_type,target_id,body:'@소유자 @Claude 흐름 확인'})).thread;
    assert.deepEqual(thread.messages[0].mentions,['owner']);
    const reply=(await api('/threads/'+thread.id+'/messages',a,{body:'@여름 @Codex 검토'})).thread.messages[1];
    assert.deepEqual(reply.mentions,[bob.self.id]);
    await api(ask,owner,{messageId:reply.id,threadId:thread.id,agent:'Codex'});
    assert.equal(inputs.at(-1)?.history[0].author,'여름');
    await api('/threads/'+thread.id+'/messages',b,{body:'모델 대기 중 추가 의견'});
    finish({status:'done',answer:'검토 결과'});
    const updated=(await api('/flows/f_sample/threads',b)).threads.find((item:any)=>item.id===thread.id);
    assert.equal(updated.messages[1].request.answer,'검토 결과');
    assert.equal(updated.messages[2].author,'여름');
  }
  await restart();
  const result=await api(chat,b);
  assert.equal(result.messages[0].request.answer,'@Claude 다음 차례');
  assert.equal(result.messages[1].request.status,'offline');
  assert.equal(inputs.length,5);
  assert.equal((await api('/flows/f_sample/threads',a)).threads.length,3);
  assert.ok(!JSON.stringify(await api('/settings')).includes('흐름 확인'));
});

test('chat is board-local and paged without gaps, including after reconnect',async t=>{
  const {api,enable,socket}=await fixture(t);
  const {a,b}=await enable();
  const other=(await api('/flows',owner,{title:'other'})).doc.flow.id;
  const path='/flows/'+other+'/room';
  await api(path,owner,{});
  await api(path+'/chat',a,undefined,403);
  await api(path+'/chat',a,{body:'cross'},403);
  assert.deepEqual((await api(path+'/chat')).messages,[]);
  await api(room+'/chat',a,{body:' '.repeat(42)},400);
  await api(room+'/chat',b,{body:'a'.repeat(4001)},400);
  for(let i=0;i<52;i++)await api(room+'/chat',a,{body:String(i)});
  await socket(b);
  const page=await api(room+'/chat',b);
  assert.equal(page.messages.length,50);
  assert.equal(page.more,true);
  const before=await api(room+'/chat?before='+page.messages[0].seq,b);
  assert.equal(before.more,false);
  assert.deepEqual([...before.messages,...page.messages].map(m=>m.body),Array.from({length:52},(_,i)=>String(i)));
});

test('stop terminates only this room, retains chat, and never revives old keys or anonymous access',async t=>{
  const {api,socket,enable,restart}=await fixture(t);
  const {a,b}=await enable();
  const other=(await api('/flows',owner,{title:'other'})).doc.flow.id;
  const path='/flows/'+other+'/room';
  await api(path,owner,{});
  const c=(await api(path+'/members',owner,{name:'가을'})).token;
  const sockets=await Promise.all([socket(a),socket(b),socket(a,'f_sample',false,true)]);
  const unaffected=await socket(c,other);
  const saved=await api(room+'/chat',a,{body:'논의 보존'});
  await api(room,a,undefined,403,'DELETE');
  const closed=sockets.map(ws=>once(ws,'close',{signal:AbortSignal.timeout(2000)}));
  await api(room,owner,undefined,200,'DELETE');
  for(const [code] of await Promise.all(closed))assert.equal(code,1008);
  assert.equal(unaffected.readyState,WebSocket.OPEN);
  assert.equal((await api(path,c)).enabled,true);
  assert.equal((await api(room)).enabled,false);
  await api(room+'/members',owner,{name:'새봄'},409);
  await api(room+'/chat',owner,{body:'중지 중'},409);
  await restart();
  for(const key of ['',a,b]){
    await api('/flows/f_sample',key,undefined,403);
    await api(room+'/chat',key,undefined,403);
    await api('/flows/f_sample/ops',key,{ops:[]},403);
    await socket(key,'f_sample',true);
  }
  assert.equal((await api(room+'/chat')).messages[0].id,saved.message.id);
  await api(room,owner,{});
  await api(room,a,undefined,403);
  await socket(b,'f_sample',true);
  const newKey=(await api(room+'/members',owner,{name:'새봄'})).token;
  assert.equal((await api(room+'/chat',newKey)).messages[0].body,'논의 보존');
});

test('shared brainstorm keeps private ledger out of HTTP, socket and discussion while editor changes nodes and edges',async t=>{
  const {api,origin}=await fixture(t);
  const {doc}=await api('/flows',owner,{title:'발상',mode:'concept',starter:'brainstorm'});
  const flow_id=doc.flow.id, path='/flows/'+flow_id, brain=path+'/brainstorm';
  const source='PRIVATE_INPUT_99\nPRIVATE_STEP_01';
  await api(brain,owner,{action:'ask',structure:true,lens:'explore',targetId:doc.nodes[0].id,
    text:source,requestId:'question1',rev:0,version:0});
  const ledger=await api(brain);
  assert.equal(ledger.turns[0].text,source);
  assert.equal(ledger.turns[0].status,'done');
  await api(path+'/room',owner,{});
  const {token}=await api(path+'/room/members',owner,{name:'편집자'});
  const publicOnly=(value:unknown)=>assert.doesNotMatch(JSON.stringify(value),/PRIVATE_STEP|PRIVATE_INPUT|비공개 모델 답변/);
  await api(brain,token,undefined,403);
  await api(brain,token,{action:'ask'},403);
  const ws=new WebSocket(origin().replace('http','ws')+'/ws');
  await once(ws,'open');
  const next=async()=>JSON.parse((await once(ws,'message',{signal:AbortSignal.timeout(2000)}))[0].toString());
  const initial=next();
  ws.send(JSON.stringify({type:'hello',actor:'소유자',flow_id,token}));
  const snapshot=await initial;
  publicOnly(snapshot);
  assert.equal(snapshot.assistant,undefined);
  assert.match(snapshot.session,/^편집자#[0-9a-f]+$/);
  const node=snapshot.doc.nodes.at(-1),edge=snapshot.doc.edges[0];
  for(const op of [
    {op:'edge.update',id:edge.id,set:{target:snapshot.doc.nodes[0].id}},
    {op:'edge.delete',id:edge.id},
    {op:'node.delete',id:node.id},
    {op:'node.update',id:node.id,set:{parent:null}},
  ])publicOnly(await api(path+'/ops',token,{ops:[op],base_rev:snapshot.doc.flow.rev},409));
  assert.equal((await api(path,token)).doc.flow.rev,snapshot.doc.flow.rev);
  const protectedAttempt=next();
  ws.send(JSON.stringify({type:'ops',ops:[{op:'node.update',id:node.id,set:{title:'원문 변경'}},
    {op:'edge.update',id:edge.id,set:{label:'원문 연결 변경'}}],require_rev:snapshot.doc.flow.rev,client_seq:41}));
  assert.equal((await protectedAttempt).type,'ops_rejected');
  const update=next();
  ws.send(JSON.stringify({type:'ops',ops:[
    {op:'node.add',node:{id:'new_shared',kind:'draft',title:'새 가지',parent:node.id}},
    {op:'edge.add',edge:{id:'new_link',source:node.id,target:'new_shared'}},
    {op:'node.update',id:'new_shared',set:{title:'공동 편집'}},
    {op:'edge.update',id:'new_link',set:{label:'함께 검토'}}],require_rev:snapshot.doc.flow.rev,client_seq:42}));
  const ack=await update;
  assert.equal(ack.actor,snapshot.session);
  assert.equal(ack.client_seq,42);
  const {doc:edited}=await api(path,token);
  assert.equal(edited.nodes.find((n:any)=>n.id==='new_shared').title,'공동 편집');
  assert.equal(edited.edges.find((e:any)=>e.id==='new_link').label,'함께 검토');
  assert.equal(edited.nodes.find((n:any)=>n.id===node.id).title,node.title);
  assert.ok(!(await api(brain)).turns[0].outline.parts[0].detached);
  await api(path+'/threads',token,{target_type:'edge',target_id:edge.id,body:'@소유자 확인'});
  await api(path+'/room/chat',token,{body:'@소유자 의견'});
  for(const url of ['/flows',path,path+'/oplog',path+'/threads',path+'/room/chat'])publicOnly(await api(url,token));
  assert.equal((await api(brain)).turns[0].text,source);
});

test('MCP HTTP and board observer use the same scoped key and lose it on revocation',async t=>{
  const {api,origin,enable,socket}=await fixture(t);
  const {a}=await enable();
  const saved=[process.env.AFLOW_URL,process.env.AFLOW_EDITOR_TOKEN];
  process.env.AFLOW_URL=origin();
  process.env.AFLOW_EDITOR_TOKEN=a;
  t.after(()=>{
    for(const [i,key] of ['AFLOW_URL','AFLOW_EDITOR_TOKEN'].entries()){
      if(saved[i]===undefined)delete process.env[key];else process.env[key]=saved[i];
    }
  });
  const client=await import('../../mcp/src/client.ts');
  const bridge=await import('../../mcp/src/board.ts');
  t.after(()=>bridge.closeBoards());
  const list=await client.api('GET','/api/flows');
  assert.equal(list.viewer.actor,'봄');
  const online=await socket(a);
  t.after(()=>online.close());
  const tools=await import('../../mcp/src/tools.ts');
  const focus=tools.toolDefs.find(t=>t.name==='flow_focus')!;
  const people=await focus.run({},AbortSignal.timeout(2000)) as {participants:{flow_id:string}[]};
  assert.ok(people.participants.length>0);
  assert.ok(people.participants.every(p=>p.flow_id==='f_sample'));
  await assert.rejects(client.api('GET','/api/presence?flow_id=private'),/403/);
  await assert.rejects(client.api('GET','/api/presence'),/403/);
  await assert.rejects(focus.run({flow_id:'private'}),/403/);
  await tools.autoConnect('/private/no-project-lookup');
  assert.equal(bridge.boundFlow(),'f_sample');
  online.close();
  const board=await bridge.connectBoard('f_sample','Codex');
  const state=await board.read({flow_id:'f_sample'});
  assert.equal(state.mode,'snapshot');
  await assert.rejects(client.api('POST','/api/flows/f_sample/runs',{}),/403/);
  await assert.rejects(bridge.connectBoard('private','Codex'));
  const closed=once(board.socket,'close',{signal:AbortSignal.timeout(2000)});
  const member=(await api(room,a)).self;
  await api(room+'/members/'+member.id,owner,undefined,200,'DELETE');
  await closed;
  await assert.rejects(client.api('GET','/api/flows'),/403/);
  await assert.rejects(bridge.connectBoard('f_sample','Codex'));
});

test('legacy pending poll cannot cross first opt-in, owner may still use private assistant',async t=>{
  const {api,enable,origin}=await fixture(t);
  const poll=fetch(origin()+'/api/assistant/pending?wait=2');
  await new Promise(resolve=>setTimeout(resolve,30));
  const {a}=await enable();
  await api('/flows/f_sample/assistant',owner,{agent:'manual',body:'private inbox',intent:'chat'});
  const response=await poll;
  assert.equal(response.status,403);
  assert.doesNotMatch(await response.text(),/private inbox/);
  const {requests}=await api('/assistant/pending');
  assert.equal(requests.length,1);
  await api('/assistant/pending',a,undefined,403);
});

test('recovery marks interrupted chat and thread requests failed without replay',async t=>{
  const {Store}=await import('./store.ts');
  const {sampleContactFlow}=await import('../../core/src/sample.fixture.ts');
  const store=new Store(':memory:');
  t.after(()=>store.close());
  const doc=sampleContactFlow();
  store.saveDoc(doc);
  store.rooms.enable(doc.flow.id);
  const pending={id:'m',author:'봄',body:'@Codex',created_at:'',request:{agent:'Codex',status:'pending'} as const};
  const other={id:'m2',author:'여름',body:'다음 의견',created_at:''};
  store.rooms.append(doc.flow.id,pending);
  store.saveThread({id:'t',flow_id:doc.flow.id,target_type:'flow',target_id:null,anchor:{},status:'open',assignee:null,
    claimed_by:null,lease_until:null,base_rev:0,created_by:'봄',created_at:'',updated_at:'',messages:[pending,other],proposal:null,applied_rev:null});
  store.rooms.recover();
  assert.equal(store.rooms.message(doc.flow.id,pending.id)?.request?.status,'failed');
  assert.ok(Array.isArray(store.thread('t')?.messages));
  store.rooms.recover();
  assert.equal(store.thread('t')?.messages[0].request?.status,'failed');
  assert.deepEqual(store.thread('t')?.messages[1],other);
});

test('2,000 nodes and 4,500 edges: two authenticated editors, ack, discussion, resubscribe', {timeout:15000},async t=>{
  const {api,enable,socket}=await fixture(t);
  const flow='/flows/f_sample';
  const {doc}=await api(flow);
  const ops=[
    ...doc.nodes.map((n:any)=>({op:'node.delete',id:n.id})),
    {op:'flow.update',set:{mode:'concept'}},
    ...Array.from({length:2000},(_,i)=>({op:'node.add',node:{id:'n'+i,title:'항목 '+i,kind:'draft'}})),
    ...Array.from({length:4500},(_,i)=>({op:'edge.add',edge:{id:'e'+i,source:'n'+(i%2000),target:'n'+((i+1+Math.floor(i/2000))%2000)}})),
  ];
  const {rev}=await api(flow+'/ops',owner,{ops,base_rev:doc.flow.rev});
  const {a,b}=await enable();
  const start=performance.now();
  const [one,two]=await Promise.all([socket(a),socket(b)]);
  const opened=performance.now();
  const next=async(ws:WebSocket)=>JSON.parse((await once(ws,'message',{signal:AbortSignal.timeout(5000)}))[0].toString());
  const events=[one,two].map(next);
  one.send(JSON.stringify({type:'ops',client_seq:101,require_rev:rev,ops:[{op:'node.update',id:'n1999',set:{title:'공유 완료'}}]}));
  for(const event of await Promise.all(events))assert.equal(event.rev,rev+1);
  const saved=performance.now();
  const message=next(one);
  await api(room+'/chat',b,{body:'@봄 편집 확인'});
  assert.equal((await message).message.author,'여름');
  const chatted=performance.now();
  two.close();
  await once(two,'close');
  await socket(b);
  const reconnected=performance.now();
  const {doc:after}=await api(flow,b);
  assert.equal(after.nodes.length,2000);
  assert.equal(after.edges.length,4500);
  assert.equal(after.nodes.find((n:any)=>n.id==='n1999').title,'공유 완료');
  t.diagnostic('local socket ms '+JSON.stringify({pair:Math.ceil(opened-start),ackBoth:Math.ceil(saved-opened),
    chat:Math.ceil(chatted-saved),reconnect:Math.ceil(reconnected-chatted)}));
});

test('shared concept groups preserve edge IDs, comments and attachments across editor shortcuts and reconnect',async t=>{
  const {api,socket,restart}=await fixture(t);
  const {moduleAction}=await import('../../web/src/moduleKeys.ts');
  const {newGroup,unwrap,wrapNodes}=await import('../../web/src/groupEdit.ts');
  const {settle}=await import('../../web/src/islands.ts');
  const {doc}=await api('/flows',owner,{mode:'concept',starter:'brainstorm',title:'모듈 편집'});
  const flow_id=doc.flow.id,path='/flows/'+flow_id;
  const first=doc.nodes[0].id;
  await api(path+'/ops',owner,{ops:[
    ...['a','b','c'].map(id=>({op:'node.add',node:{id,title:id,body:'body-'+id,kind:'draft'}})),
    ...[[first,'a'],['a','b'],['b','c']].map(([source,target],i)=>({op:'edge.add',edge:{id:'link'+i,source,target,label:'선'+i}})),
  ]});
  await api(path+'/room',owner,{});
  const key=async(name:string)=>(await api(path+'/room/members',owner,{name})).token;
  const a=await key('봄'),b=await key('여름');
  const thread=(await api(path+'/threads',b,{target_type:'edge',target_id:'link0',body:'@봄 입구'})).thread;
  const before=(await api(path,a)).doc;
  const keyboard={key:'g',code:'KeyG',metaKey:true,ctrlKey:false,altKey:false,shiftKey:false,keyCode:71,isComposing:false};
  assert.equal(moduleAction(keyboard),'group');
  const wrapped=wrapNodes(before,['a','b']);
  if(wrapped.error!==undefined)assert.fail(wrapped.error);
  const result={id:wrapped.id,ops:settle(before,wrapped.ops)};
  const one=await socket(a,flow_id),two=await socket(b,flow_id);
  const received=[one,two].map(ws=>once(ws,'message',{signal:AbortSignal.timeout(2000)}));
  one.send(JSON.stringify({type:'ops',ops:result.ops,require_rev:before.flow.rev,client_seq:1}));
  for(const event of received){
    const ack=JSON.parse((await event)[0].toString());
    assert.equal(ack.type,'ops',ack.error);
    assert.equal(ack.rev,before.flow.rev+1);
  }
  await restart();
  const folded=(await api(path,b)).doc;
  const group=folded.nodes.find((n:any)=>n.id===result.id);
  assert.deepEqual(folded.nodes.filter((n:any)=>n.group===group.id).map((n:any)=>n.id),['a','b']);
  assert.deepEqual(folded.edges,before.edges);
  const update=(id:string,inputs:unknown)=>api(path+'/ops',b,{base_rev:folded.flow.rev,ops:[{op:'node.update',id,set:{inputs}}]},403);
  // Names and meanings are open to guests on a drawing without work. Conditions and value types are not.
  await update('a',[{id:'x',label:'x',description:'무엇',required:true}]);
  await update(group.id,[{id:'x',label:'x',when:'ok'}]);
  await update(group.id,[{id:'x',label:'x',schema:{type:'string'}}]);
  await update(group.id,[{id:'x',label:'x',labelLiteral:'true'}]);
  await api(path+'/ops',b,{base_rev:folded.flow.rev,ops:[
    {op:'node.update',id:group.id,set:{inputs:[{id:'new',label:'port'}]}},
    {op:'node.update',id:group.id,set:{kind:'draft'}},
  ]},403);
  assert.equal(moduleAction({...keyboard,shiftKey:true}),'dissolve');
  const undo=unwrap(folded,group.id);
  if(undo.error!==undefined)assert.fail(undo.error);
  const restored=(await api(path+'/ops',b,{base_rev:folded.flow.rev,ops:undo.ops})).doc;
  assert.deepEqual(restored.edges,before.edges);
  assert.deepEqual(restored.nodes.map((n:any)=>n.body),before.nodes.map((n:any)=>n.body));
  assert.equal(moduleAction({...keyboard,altKey:true}),'create');
  const created=newGroup(restored,{x:420,y:220});
  await api(path+'/ops',a,{base_rev:restored.flow.rev,ops:created.ops});
  const after=await api(path,b);
  assert.equal(after.threads[0].id,thread.id);
  assert.equal(after.threads[0].status,'open');
  assert.equal(after.threads[0].target_id,'link0');
  assert.equal(after.doc.nodes.length,before.nodes.length+1);
  // An editor may take back the first socket of a node, which had no list of them before.
  const {changePort}=await import('../../web/src/portCommands.ts');
  const {prepareHistoryEdit}=await import('../../web/src/editHistory.ts');
  let now=after.doc;
  for(const [id,list] of [['c','outputs'],[created.id,'inputs']] as const){
    const added=settle(now,changePort(now,id,list,{kind:'add'}).ops!),{entry}=prepareHistoryEdit(now,added);
    const was=now.nodes.find((n:any)=>n.id===id);
    now=(await api(path+'/ops',b,{base_rev:now.flow.rev,ops:added})).doc;
    assert.equal(now.nodes.find((n:any)=>n.id===id)[list].length,1);
    now=(await api(path+'/ops',b,{base_rev:now.flow.rev,ops:entry!.undo})).doc;
    assert.deepEqual(now.nodes.find((n:any)=>n.id===id),was);
  }
  await api(path+'/ops',b,{base_rev:now.flow.rev,ops:[{op:'node.update',id:'a',set:{inputs:'x'}}]},403);
  // On a board that runs, sockets stay with the owner.
  await api(path+'/ops',owner,{base_rev:now.flow.rev,ops:[{op:'node.add',node:{id:'work',kind:'agent',title:'일'}}]});
  await api(path+'/ops',b,{ops:[{op:'node.update',id:'a',set:{inputs:null}}]},403);
});

test('joining, checking room state, sending a chat and asking a model do not re-read the graph',async t=>{
  const {Store}=await import('./store.ts');
  const {api,enable}=await fixture(t);
  const read=t.mock.method(Store.prototype,'doc');
  const {a}=await enable();
  await api(room,a);
  await api('/flows/f_sample/runs');
  const {message}=await api(room+'/chat',a,{body:'@Codex test'});
  await api(room+'/ask',owner,{messageId:message.id,agent:'Codex'});
  await api(room+'/chat',a);
  assert.equal(read.mock.callCount(),0);
});

test('editor history starts at issuance, including re-sharing and server restart',async t=>{
  const {api,restart}=await fixture(t);
  const {doc}=await api('/flows',owner,{title:'공개 보드',mode:'concept',starter:'brainstorm'});
  const flow='/flows/'+doc.flow.id,root=doc.nodes[0].id;
  const update=(title:string,body='')=>api(flow+'/ops',owner,{ops:[
    {op:'flow.update',set:{title}},{op:'node.update',id:root,set:{title,body}}
  ]});
  await update('PRIVATE_HEADING','PRIVATE_AUTO_QUESTION');
  await update('공개 제목');
  const grant=async(name:string)=>{
    await api(flow+'/room',owner,{});
    return (await api(flow+'/room/members',owner,{name})).token as string;
  };
  const early=await grant('첫편집자');
  await update('함께 본 편집');
  const late=await grant('나중편집자');
  const read=async(key:string)=> (await api(flow+'/oplog?since=-1',key)).entries;
  assert.match(JSON.stringify(await read(owner)),/PRIVATE_AUTO_QUESTION/);
  assert.doesNotMatch(JSON.stringify(await read(early)),/PRIVATE_/);
  assert.equal((await read(early)).length,1);
  assert.deepEqual(await read(late),[]);
  await api(flow+'/room',owner,undefined,200,'DELETE');
  await update('PRIVATE_PAUSE');
  await update('공개 재개');
  const third=await grant('재개후');
  await update('마지막 편집');
  await restart();
  const log=await read(third);
  assert.equal(log.length,1);
  assert.match(JSON.stringify(log),/마지막 편집/);
  assert.doesNotMatch(JSON.stringify(log),/PRIVATE_/);
  assert.equal((await read(owner)).length,6);
});

test('module comments keep step zero separate from a node and never publish a private stage label',async t=>{
  const {api,restart}=await fixture(t);
  const {doc}=await api('/flows',owner,{title:'발상',mode:'concept',starter:'brainstorm'});
  const path='/flows/'+doc.flow.id;
  await api(path+'/brainstorm',owner,{action:'ask',structure:true,lens:'explore',targetId:doc.nodes[0].id,
    text:'PRIVATE_INPUT_99\nPRIVATE_STEP_01',requestId:'comment1',rev:0,version:0});
  const t1=(await api(path+'/brainstorm')).turns[0];
  const node=t1.outline.parts[0].nodeId;
  const module={map:t1.createdAt,step:0};
  await api(path+'/room',owner,{});
  const {token}=await api(path+'/room/members',owner,{name:'라온'});
  const comment={target_type:'node',target_id:node,body:'@라온 확인',anchor:{module,quote:'PRIVATE_INPUT_99'}};
  const post=path+'/threads';
  await api(post,token,comment,403);
  for(const bad of [{...module,step:1},{...module,map:'not-an-existing-plan'},{...module,step:0.5}])
    await api(post,owner,{...comment,anchor:{module:bad}},409);
  await api(post,owner,{...comment,target_id:doc.nodes[0].id},409);
  const a=(await api(post,owner,comment)).thread;
  const b=(await api(post,token,{...comment,anchor:{},body:'노드에만'})).thread;
  assert.deepEqual(a.anchor.module,module);
  assert.equal(b.anchor.module,undefined);
  assert.equal(a.messages[0].mentions.length,1);
  await api('/threads/'+a.id+'/messages',token,{body:'확인했습니다.'});
  await restart();
  const list=(await api(post,token)).threads;
  assert.equal(list.length,2);
  assert.deepEqual(list.find((r:any)=>r.id===a.id).anchor.module,module);
  assert.equal(list.find((r:any)=>r.id===a.id).messages.length,2);
  assert.doesNotMatch(JSON.stringify(list),/PRIVATE_INPUT|PRIVATE_STEP|comment1/);
});

test('an old comment cannot land on a replacement with the same ID',async t=>{
  const {api}=await fixture(t);
  const {doc}=await api('/flows',owner,{title:'자유 노드',mode:'concept'});
  const path='/flows/'+doc.flow.id;
  const node={kind:'draft',id:'stable-id',title:'원래 대상'};
  const {rev}=await api(path+'/ops',owner,{ops:[{op:'node.add',node}]});
  const comment={target_type:'node',target_id:node.id,body:'그때의 대상',base_rev:rev};
  await api(path+'/ops',owner,{ops:[{op:'node.update',id:doc.nodes[0].id,set:{title:'무관한 변경'}}]});
  await api(path+'/threads',owner,comment);
  await api(path+'/ops',owner,{ops:[{op:'node.delete',id:node.id}]});
  await api(path+'/ops',owner,{ops:[{op:'node.add',node:{...node,title:'바뀐 대상'}}]});
  await api(path+'/threads',owner,comment,409);
  assert.equal((await api(path+'/threads')).threads.length,1);
});

test('모든 공유를 중지한 소유자만 개인 모드로 돌아가고, 나눠 준 키는 다시 켜도 살아나지 않는다',async t=>{
  const {api,socket,enable,restart}=await fixture(t);
  const {a,b}=await enable(),end=(key:string,status=200)=>api('/sharing',key,undefined,status,'DELETE');
  const kept=(await api(room+'/chat',owner,{body:'남길 말'})).message.id;
  assert.match((await end(owner,409)).error,/공유 중인 보드가 있습니다/);
  for(const key of ['',a,'unknown'])await end(key,403);
  assert.match((await api('/node-add',a,{flow_id:'f_sample',title:'판본 없음'},400)).error,/base_rev/);
  await api(room,owner,undefined,200,'DELETE');
  for(const key of ['',a])await end(key,403);
  await api('/flows','',undefined,403);
  await end(owner);
  assert.ok((await api('/flows','')).flows.length);
  (await socket('')).close();
  await restart();
  assert.ok((await api('/flows','')).flows.length,'다시 켜도 개인 모드다');
  assert.equal((await api(room,owner,{})).enabled,true);
  for(const key of [a,b]){await api('/flows',key,undefined,403);await socket(key,'f_sample',true);}
  assert.ok((await api(room+'/chat',owner)).messages.some((m:{id:string})=>m.id===kept),'채팅은 남는다');
});

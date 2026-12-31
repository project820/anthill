import { confirmedFetch, fakeTouch } from './confirm.fixture.ts';
import { seed } from './seed.fixture.ts';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test,type TestContext} from 'node:test';
import WebSocket from 'ws';
import {createApp} from './app.ts';
import {guestToken,screenAt} from './session.fixture.ts';

async function desktop(t:TestContext) {
  const dataDir=await mkdtemp(join(tmpdir(),'anthill-desktop-'));
  seed(dataDir);
  const start=()=>createApp({ touch: fakeTouch,listModels:async()=>[],dataDir,humanToken:'fixture-owner',activityHome:dataDir,projectDir:dataDir,
    roomModel:async()=>({status:'done',answer:'확인'}),brainstormGenerator:async()=>assert.fail()});
  let app=start(),origin=await app.listen(0);
  const token=guestToken(dataDir);
  const sockets:WebSocket[]=[];
  t.after(async()=>{ for(const ws of sockets)ws.terminate(); await app.close();await rm(dataDir,{recursive:true,force:true}); });
  const headers=()=>({...screenAt(origin),'x-human-token':token});
  async function api(path:string,body?:object,status=200,custom:Record<string,string>=headers(),method=body?'POST':'GET'){
    const res=await confirmedFetch(origin+'/api'+path,{method,headers:custom,body:JSON.stringify(body)});
    assert.equal(res.status,status,path);
    const value=await res.json();
    assert.doesNotMatch(JSON.stringify(value),/fixture-owner/);
    return value;
  }
  async function socket(fromBrowser:boolean){
    const ws=new WebSocket(origin.replace('http','ws')+'/ws',fromBrowser?{origin}:{});
    sockets.push(ws);
    await once(ws,'open');
    const first=once(ws,'message',{signal:AbortSignal.timeout(2500)});
    ws.send(JSON.stringify({type:'hello',flow_id:'f_sample',actor:'local',...(fromBrowser && {token})}));
    assert.equal(JSON.parse(String((await first)[0])).type,'snapshot');
    return ws;
  }
  return {api,headers,socket,restart:async()=>{await app.close();app=start();origin=await app.listen(0);}};
}

test('새 탭과 서버 재시작 뒤에도 로그인한 채로 발상 기록, 주석, 채팅을 편집한다',async t=>{
  const {api,restart,headers}=await desktop(t);
  const viewer=(await api('/flows')).viewer;
  assert.equal(viewer.desktop,true);
  assert.equal(viewer.role,'local');
  const {doc}=await api('/flows',{title:'구상',mode:'concept',starter:'brainstorm'});
  const base='/flows/'+doc.flow.id;
  const room=await api(base+'/room');
  assert.ok(room.local && !room.locked && room.members.length===1);
  const withoutOrigin:Record<string,string>={...headers()};
  delete withoutOrigin.origin;
  assert.equal((await api(base+'/brainstorm',undefined,200,withoutOrigin)).version,0);
  await api(base+'/brainstorm',{action:'write',targetId:doc.nodes[0].id,text:'편집한 흐름',version:0,rev:0,requestId:'manual-01'});
  const {thread}=await api(base+'/threads',{target_type:'flow',body:'@Codex 검토'});
  assert.deepEqual(thread.messages[0].agents,['Codex']);
  const reply=await api('/threads/'+thread.id+'/messages',{body:'@Claude 검토'});
  assert.deepEqual(reply.thread.messages[1].agents,['Claude']);
  await api('/threads/'+thread.id+'/resolve',{});
  await api(base+'/room/chat',{body:'@Claude 제안'});
  await restart();
  assert.equal((await api(base+'/brainstorm')).turns[0].text,'편집한 흐름');
  assert.deepEqual((await api(base+'/room/chat')).messages[0].agents,['Claude']);
  assert.equal((await api(base+'/threads')).threads[0].messages.length,2);
  assert.equal((await api('/flows',undefined,200,{})).viewer.desktop,undefined);
});

test('주인이 아닌 사람의 창은 에이전트를 시작하고 결과를 확인하지만, 명령은 허락하지 못한다',async t=>{
  const {api,headers}=await desktop(t);
  const {doc}=await api('/flows',{title:'확인',mode:'concept'}),path='/flows/'+doc.flow.id;
  await api(path+'/ops',{ops:[{op:'node.add',node:{id:'look',kind:'approval',title:'고르기',outputs:[{id:'y',label:'승인',when:'approved'},{id:'n',label:'거절',when:'rejected'}]}},
    {op:'node.add',node:{id:'cmd',kind:'task',title:'명령',run:['echo','x']}},{op:'edge.add',edge:{id:'e',source:'look',source_port:'y',target:'cmd'}}]});
  const start=async()=>(await api(path+'/runs',{inputs:{}})).run,run=await start(),at='/runs/'+run.run.id;
  await api(at+'/auto',{agents:['codex']},403,{});
  assert.deepEqual(await api(at+'/auto',{agents:['codex']}),{started:true});
  const ask=run.approvals[0],body={decision:'approved',args_hash:ask.args_hash,visit:ask.visit,note:'1번으로'};
  for(const custom of [{},{'x-anthill-desktop':'1','x-human-token':headers()['x-human-token']},{...headers(),'sec-fetch-site':'cross-site'}] as Record<string,string>[])await api(at+'/approvals/look/decide',body,403,custom);
  await api(at+'/approvals/look/decide',{...body,always_allow:true},403);
  const next=(await api(at+'/approvals/look/decide',body)).run;
  assert.deepEqual(next.steps.find((s:any)=>s.node_id==='look').output,{title:'고르기',answer:'1번으로'});
  const command=next.approvals.find((a:any)=>a.node_id==='cmd');
  assert.equal(command.status,'pending');
  await api(at+'/approvals/cmd/decide',{decision:'approved',args_hash:command.args_hash,visit:command.visit},403);
  assert.equal((await api(at+'/approvals/cmd/decide',{decision:'approved',args_hash:command.args_hash,visit:command.visit},200,{'x-human-token':'fixture-owner'})).run.approvals.find((a:any)=>a.node_id==='cmd').status,'approved');
  // 항상 허용한 명령도, 주인이 아닌 사람이 확인한 실행에서는 다시 묻는다.
  const owner={'x-human-token':'fixture-owner'},pass=async(custom?:Record<string,string>)=>{
    const {run,approvals}=await start(),url='/runs/'+run.id+'/approvals/',look=approvals[0];
    const passed=(await api(url+'look/decide',{decision:'approved',args_hash:look.args_hash,visit:look.visit},200,custom)).run;
    return {url,ask:passed.approvals.find((a:any)=>a.node_id==='cmd')};
  };
  const first=await pass(owner);
  await api(first.url+'cmd/decide',{decision:'approved',args_hash:first.ask.args_hash,visit:first.ask.visit,always_allow:true},200,owner);
  assert.equal((await pass(owner)).ask.status,'approved');
  assert.equal((await pass()).ask.status,'pending');
  await api(at+'/approvals/look/decide',{...body,note:'가'.repeat(4001)},400);
  const other=(await start()).run.id;
  assert.equal((await api('/runs/'+other+'/cancel',{})).run.run.status,'cancelled');
  // 함께 쓰기 시작하면 이 창도 초대 키가 있어야 한다.
  await api(path+'/room',{},200,{'x-human-token':'fixture-owner'});
  await api(at+'/auto',{agents:['codex']},403);
});

test('브라우저 편집은 개인 보드에서만 허용하고 공유와 키 발급 권한은 주지 않는다',async t=>{
  const {api,headers,restart}=await desktop(t);
  const path='/flows/f_sample/room';
  for(const custom of [{},{'x-anthill-desktop':'1','x-human-token':headers()['x-human-token']},{...headers(),'sec-fetch-site':'cross-site'},
    {...headers(),origin:'https://invalid.example'},{...headers(),origin:headers().origin.replace('127.0.0.1','localhost')},
    {...headers(),'x-editor-token':'edit_invalid'}] as Record<string,string>[])
    await api(path,undefined,403,custom);
  await api(path+'/chat',{body:'blocked'},403,{'x-anthill-desktop':'1','sec-fetch-site':'same-origin','x-human-token':headers()['x-human-token']});
  await api(path,{},403);
  await api(path+'/members',{name:'사용자'},403);
  await api('/flows/f_sample/trusted',undefined,403);
  const owner={'x-human-token':'fixture-owner'};
  await api(path+'/chat',{body:'개인 메시지'});
  await api(path,{},200,owner);
  await api('/flows',undefined,403);
  const {token}=await api(path+'/members',{name:'이전사용자'},200,owner);
  const editor={...headers(),'x-editor-token':token};
  assert.equal((await api('/flows',undefined,200,editor)).viewer.role,'editor');
  assert.deepEqual((await api(path+'/chat',undefined,200,editor)).messages,[]);
  await api('/flows/f_sample/brainstorm',undefined,403,editor);
  await restart();
  await api('/flows',undefined,403);
  assert.equal((await api(path,undefined,200,owner)).locked,true);
});

test('개인 보드 채팅은 같은 출처의 웹 창에만 실시간 전송한다',async t=>{
  const {api,socket}=await desktop(t);
  const ui=await socket(true),other=await socket(false);
  const events:string[]=[];
  other.on('message',data=>events.push(JSON.parse(String(data)).type));
  const next=once(ui,'message',{signal:AbortSignal.timeout(2500)});
  await api('/flows/f_sample/room/chat',{body:'로컬 대화'});
  assert.equal(JSON.parse(String((await next)[0])).message.body,'로컬 대화');
  const after=once(other,'message',{signal:AbortSignal.timeout(2500)});
  await api('/flows/f_sample/threads',{target_type:'flow',body:'일반 주석'});
  await after;
  assert.deepEqual(events,['threads']);
});

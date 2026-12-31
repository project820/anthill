import { confirmedFetch, fakeTouch } from './confirm.fixture.ts';
import { fakeProxy } from './seed.fixture.ts';
import assert from 'node:assert/strict';
import {chmod,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test,type TestContext} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import type {ModelSelection} from '@aflow/core';
import {createApp} from './app.ts';
import {guestAt} from './session.fixture.ts';
import type {RoomModel} from './room-model.ts';
import {createAssistantAdapter} from './adapters/index.ts';

const owner='fixture-owner';
async function fixture(t:TestContext,options:{roomModel?:RoomModel;openCodexUrl?:string;executables?:Record<string,string>}={}){
  const dataDir=await mkdtemp(join(tmpdir(),'anthill-onboarding-'));
  const app=createApp({ touch: fakeTouch,dataDir,humanToken:owner,activityHome:dataDir,projectDir:dataDir,cwd:dataDir,openCodexUrl:'http://127.0.0.1:1/v1',
    brainstormGenerator:async()=>assert.fail(),roomModel:async()=>assert.fail(),listModels:async()=>[],...options});
  const origin=await app.listen(0);
  t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true});});
  const desktop=guestAt(origin,dataDir);
  async function api(path:string,body?:object,{status=200,headers=desktop,method=body?'POST':'GET'}={}){
    const res=await confirmedFetch(origin+'/api'+path,{method,headers,body:JSON.stringify(body)});
    assert.equal(res.status,status,method+' '+path);
    return await res.json() as any;
  }
  return {api,origin,dataDir,desktop};
}

test('노드 이력은 만든 사람과 바뀐 항목을 알려 주고 위치 이동은 따로 센다',async t=>{
  const {api,desktop}=await fixture(t);
  const {doc}=await api('/flows',{title:'이력',mode:'concept',starter:'practice'}),base='/flows/'+doc.flow.id;
  const say=(actor:string,ops:object[])=>api(base+'/ops',{ops},{headers:{...desktop,'x-actor':actor}});
  assert.deepEqual(await api(base+'/history/n_practice_topic'),{entries:[],more:0,moves:0,partial:false});
  await say('claude',[{op:'node.add',node:{id:'a',title:'첫 이름'}},{op:'node.add',node:{id:'b',title:'다른 노드'}}]);
  await say('codex',[{op:'node.update',id:'a',set:{title:'새 이름',x:5}}]);
  await say('me',[{op:'node.update',id:'a',set:{x:10,y:20}}]);
  await say('me',[{op:'node.update',id:'b',set:{title:'무관'}}]);
  await say('me',[{op:'node.delete',id:'a'}]);
  await say('me',[{op:'node.add',node:{id:'a',title:'새 이름'}}]);
  const story=await api(base+'/history/a');
  assert.equal(story.created.actor,'claude');
  assert.equal(story.moves,1);
  assert.deepEqual(story.entries.map((e:any)=>[e.what,e.actor,e.fields]),[['restored','me',[]],['deleted','me',[]],['changed','codex',['title']],['created','claude',[]]]);
  assert.equal(story.entries[2].title,'새 이름');
  await api('/flows/missing/history/a',undefined,{status:404});
});

test('초대받은 편집자는 자기 보드에서 초대 뒤의 이력만 본다',async t=>{
  const {api}=await fixture(t),human={'x-human-token':owner};
  const {doc}=await api('/flows',{title:'공유',mode:'concept',starter:'practice'},{headers:human}),base='/flows/'+doc.flow.id;
  const other=(await api('/flows',{title:'다른 보드',mode:'concept',starter:'practice'},{headers:human})).doc.flow.id;
  await api(base+'/ops',{ops:[{op:'node.add',node:{id:'a',title:'비공개였던 이름'}}]},{headers:human});
  await api(base+'/room',{},{headers:human});
  const {token}=await api(base+'/room/members',{name:'여름'},{headers:human}),guest={'x-editor-token':token};
  await api(base+'/ops',{ops:[{op:'node.update',id:'a',set:{title:'함께 정한 이름'}}],base_rev:(await api(base,undefined,{headers:guest})).doc.flow.rev},{headers:guest});
  const seen=await api(base+'/history/a',undefined,{headers:guest});
  assert.equal(seen.partial,true);
  assert.equal(seen.created,undefined);
  assert.deepEqual(seen.entries.map((e:any)=>[e.actor,e.title]),[['여름','함께 정한 이름']]);
  assert.doesNotMatch(JSON.stringify(seen),/비공개였던/);
  assert.equal((await api(base+'/history/a',undefined,{headers:human})).entries.length,2);
  // Brought back after the invitation: that is not making it.
  await api(base+'/ops',{ops:[{op:'node.add',node:{id:'back',title:'지운 노드'}},{op:'node.delete',id:'back'}]},{headers:human});
  const late=(await api(base+'/room/members',{name:'가을'},{headers:human})).token;
  await api(base+'/ops',{ops:[{op:'node.add',node:{id:'back',title:'되살린 노드'}}]},{headers:human});
  const back=await api(base+'/history/back',undefined,{headers:{'x-editor-token':late}});
  assert.deepEqual([back.created,back.entries.map((e:any)=>e.what)],[undefined,['restored']]);
  await api('/flows/'+other+'/history/n_practice_topic',undefined,{status:403,headers:guest});
  for(const path of ['/connections','/connections?again=1'])await api(path,undefined,{status:403,headers:guest});
  await api('/connections',{agent:'codex'},{status:403,headers:guest});
  await api('/settings',{mentions:{Codex:{model:'x',effort:null}}},{status:403,headers:guest,method:'PUT'});
});

test('멘션은 설정한 모델로 묻고, 나중에 설정을 바꿔도 답에는 그때의 모델이 남는다',async t=>{
  const asked:[string,ModelSelection|undefined][]=[];
  const proxy=await fakeProxy('gpt-6.1-terra','gpt-6.3-astra');t.after(proxy.close);
  const {api}=await fixture(t,{openCodexUrl:proxy.url,roomModel:async(agent,_input,_signal,selection)=>{asked.push([agent,selection]);return {status:'done',answer:'답',...(agent==='Claude'&&{served:'claude-opus-5-6'})};}});
  const first=await api('/settings');
  assert.deepEqual(first.mentions,{Codex:{model:'gpt-6.1-terra',effort:null},Claude:{model:'opus',effort:null},Grok:{model:null,effort:null}});
  const saved=await api('/settings',{mentions:{Codex:{model:'gpt-6.3-astra',effort:'high'}}},{method:'PUT'});
  assert.deepEqual(saved.mentions,{Codex:{model:'gpt-6.3-astra',effort:'high'},Claude:{model:'opus',effort:null},Grok:{model:null,effort:null}});
  assert.deepEqual(saved.assistant,first.assistant);
  assert.equal((await api('/settings',{mentions:{Codex:{model:null}}},{method:'PUT'})).mentions.Codex.model,'gpt-6.1-terra');
  for(const model of ['--danger','a b'])await api('/settings',{mentions:{Claude:{model}}},{method:'PUT',status:400});
  await api('/settings',{mentions:{Codex:{model:'gpt-6.3-astra',effort:'high'}}},{method:'PUT'});
  const {doc}=await api('/flows',{title:'질문',mode:'concept',starter:'practice'}),base='/flows/'+doc.flow.id;
  const answer=async(name:string)=>{
    const {message}=await api(base+'/room/chat',{body:'@'+name+' 질문'});
    await api(base+'/room/ask',{messageId:message.id,agent:name});
    for(let i=0;i<100;i++){
      const row=(await api(base+'/room/chat')).messages.find((m:any)=>m.id===message.id);
      if(row.request.status!=='pending')return row.request;
      await delay(5);
    }
  };
  assert.deepEqual(await answer('Codex'),{agent:'Codex',model:'gpt-6.3-astra',effort:'high',status:'done',answer:'답'});
  assert.equal((await answer('Claude')).served,'claude-opus-5-6');
  assert.deepEqual(asked,[['Codex',{model:'gpt-6.3-astra',effort:'high'}],['Claude',{model:'opus',effort:null}]]);
  await api('/settings',{mentions:{Codex:{model:'gpt-6.1-terra'}}},{method:'PUT'});
  assert.equal((await api(base+'/room/chat')).messages[0].request.model,'gpt-6.3-astra');
});

async function program(folder:string,name:string,script:string){
  const path=join(folder,name);
  await writeFile(path,'#!'+process.execPath+'\nconst args=process.argv.slice(2),fs=require("node:fs");'+script);
  await chmod(path,0o755);
  return path;
}

test('연결 점검은 프로그램에 직접 묻고, 등록은 없을 때만 한 번 더한다',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'anthill-programs-'));
  // Registering also links the skill below the home folder. That one is not for a test to change.
  const {HOME}=process.env;process.env.HOME=folder;
  t.after(()=>{if(HOME===undefined)delete process.env.HOME;else process.env.HOME=HOME;return rm(folder,{recursive:true,force:true});});
  const state=join(folder,'added'),calls=join(folder,'calls');
  const codex=await program(folder,'codex','const f='+JSON.stringify(state)+';fs.appendFileSync('+JSON.stringify(calls)+',args.slice(0,2).join(" ")+"\\n");'+
    'if(args[0]==="--version")console.log("codex-cli 0.169.0");'+
    'else if(args[0]==="login")console.error("Logged in using ChatGPT");'+
    'else if(args[1]==="get"){if(!fs.existsSync(f)){console.error("Error: No MCP server named");process.exit(1);}const said=JSON.parse(fs.readFileSync(f)),env=Object.fromEntries(said.filter(a=>/^AFLOW_/.test(a)).map(a=>a.split("=")));console.log(JSON.stringify({enabled:true,transport:{command:said.at(-1),env}}));}'+
    'else if(args[1]==="add")fs.writeFileSync(f,JSON.stringify(args));');
  const claude=await program(folder,'claude','if(args[0]==="--version")console.log("2.1.355 (Claude Code)");'+
    'else if(args[0]==="auth"){console.log(JSON.stringify({loggedIn:false}));process.exit(1);}'+
    'else console.log("agentic-flow:\\n  Command: /old/aflow-mcp\\n  Environment:\\n    AFLOW_EDITOR_TOKEN=edit_secret\\n    AFLOW_URL=http://127.0.0.1:4848");');
  const {api,origin}=await fixture(t,{executables:{codex,claude,grok:join(folder,'missing')}});
  const found=await api('/connections');
  assert.deepEqual(found.codex,{installed:true,version:'0.169.0',signedIn:true,tools:'none',skill:'none'});
  assert.deepEqual(found.claude,{installed:true,version:'2.1.355',signedIn:false,tools:'elsewhere',skill:'none'});
  assert.deepEqual(found.grok,{installed:false,ready:false,tools:'unknown',skill:'none'});
  assert.deepEqual(found.proxy,{ready:false,models:0,grok:false,chosen:true,address:'http://127.0.0.1:1'});
  assert.doesNotMatch(JSON.stringify(found),/edit_secret|\/old\//);
  await api('/connections',{agent:'claude'},{status:409});
  await api('/connections',{agent:'manual'},{status:400});
  const both=await Promise.allSettled([api('/connections',{agent:'codex'}),api('/connections',{agent:'codex'})]);
  assert.deepEqual(both.map(r=>r.status).sort(),['fulfilled','rejected'],'동시에 눌러도 한 번만 더한다');
  assert.equal((await api('/connections?again=1')).codex.tools,'ready');
  const added=JSON.parse(await readFile(state,'utf8')) as string[];
  assert.deepEqual(added.slice(0,7),['mcp','add','agentic-flow','--env','AFLOW_ACTOR=codex','--env','AFLOW_URL='+origin]);
  assert.match(added.at(-1)!,/scripts\/aflow-mcp$/);
  await api('/connections',{agent:'codex'},{status:409});
  assert.equal((await readFile(calls,'utf8')).split('\n').filter(line=>line==='mcp add').length,1);
  // Without the marks of this Mac's own window there is nothing to see or change.
  // Once sharing is on, an entry without a key opens nothing, and saying it is ready would be wrong.
  const human={'x-human-token':owner},{doc}=await api('/flows',{title:'공유',mode:'concept'});
  await api('/flows/'+doc.flow.id+'/room',{},{headers:human});
  const locked=await api('/connections?again=1',undefined,{headers:human});
  assert.equal(locked.codex.tools,'key');
  assert.match(locked.byHand.codex,/^codex mcp remove agentic-flow && codex mcp add agentic-flow .*AFLOW_EDITOR_TOKEN=YOUR_KEY -- .*scripts\/aflow-mcp'?$/);
  await api('/connections',{agent:'codex'},{status:409,headers:human});
  // A key from then opens nothing once everybody is back to working alone.
  await writeFile(state,JSON.stringify([...added.slice(0,-2),'--env','AFLOW_EDITOR_TOKEN=edit_secret',...added.slice(-2)]));
  assert.equal((await api('/connections?again=1',undefined,{headers:human})).codex.tools,'ready');
  await api('/flows/'+doc.flow.id+'/room',undefined,{method:'DELETE',headers:human});
  await api('/sharing',undefined,{method:'DELETE',headers:human});
  assert.equal((await api('/connections?again=1')).codex.tools,'stale');
  await api('/connections',undefined,{status:403,headers:{}});
  await api('/connections',{agent:'codex'},{status:403,headers:{}});
});

test('Claude의 답에는 프로그램이 알려 준 실제 모델을 적는다',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'anthill-served-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const claude=await program(folder,'claude','console.log(JSON.stringify({structured_output:{reply:"답",summary:"",questions:[],ops_json:"[]"},modelUsage:{"claude-haiku-5-5":{outputTokens:3},"claude-opus-5-6":{outputTokens:90}}}));');
  assert.equal((await createAssistantAdapter('claude',claude,{model:'opus'})('질문',{timeoutMs:5000})).served,'claude-opus-5-6');
});


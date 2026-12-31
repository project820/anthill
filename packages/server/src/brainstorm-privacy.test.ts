import { confirmedFetch, fakeTouch } from './confirm.fixture.ts';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import WebSocket from 'ws';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {test} from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {boardCaptions} from '@aflow/core';
import type {BrainOutput,BrainState,FlowDoc} from '@aflow/core';
import {boardSource} from '../../web/src/unifiedPlan.ts';
import {editableMap} from '../../web/src/editableMap.ts';
import {createApp} from './app.ts';

for(const mode of ['cancel','error','success','echo','label']){
  test('구조화 입력과 인용은 인증된 원장에만 노출한다 '+mode,async t=>{
    const dataDir=await mkdtemp(join(process.cwd(),'.brain-privacy-'));
    const token='fake-token',quote='PRIVATE_QUOTE_1234',text='SOURCE_PREFIX_9876\n'+quote+'\nSOURCE_SUFFIX_5432';
    let finish!:(o:BrainOutput)=>void;
    const app=createApp({ touch: fakeTouch,listModels:async()=>[],dataDir,cwd:dataDir,projectDir:dataDir,activityHome:dataDir,humanToken:token,
      openCodexUrl:'http://127.0.0.1:1/v1',executables:{codex:join(dataDir,'disabled'),grok:join(dataDir,'disabled')},
      brainstormGenerator:()=>new Promise(resolve=>{finish=resolve;})});
    t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true});});
    const origin=await app.listen(0,'127.0.0.1');
    async function request<T=unknown>(path:string,body?:object,human=false,status=200):Promise<T>{
      const response=await confirmedFetch(origin+'/api'+path,{method:body?'POST':'GET',body:JSON.stringify(body),
        headers:{'content-type':'application/json',connection:'close',...(human?{'x-human-token':token}:{})},
        signal:AbortSignal.timeout(3000)});
      assert.equal(response.status,status);
      return await response.json() as T;
    }
    const {doc}=await request<{doc:FlowDoc}>('/flows',{title:'첫 생각',mode:'concept',starter:'brainstorm'});
    const path='/flows/'+doc.flow.id,brain=path+'/brainstorm',requestId='question1';
    const ask={action:'ask',structure:true,lens:'explore',targetId:doc.nodes[0].id,text,requestId,rev:0,version:0};
    const pending=await request<BrainState>(brain,ask,true);
    assert.equal(pending.turns[0].text,text);
    async function checkPublic(){
      for(const url of ['/flows',path,path+'/oplog?since=-1']){
        const value=await request(url);
        assert.doesNotMatch(JSON.stringify(value),/SOURCE_PREFIX_9876|PRIVATE_QUOTE_1234|SOURCE_SUFFIX_5432|PRIVATE_LABEL_912|PRIVATE_STAGE_1|PRIVATE_ROLE_1/,url);
      }
      await request(brain,undefined,false,403);
    }
    await checkPublic();
    if(mode==='cancel')await request(brain,{action:'cancel',turnId:requestId,rev:1,version:pending.version},true);
    if(mode==='label')finish({reply:'답',understanding:'개요',ideas:[],
      outline:{title:'진행 PRIVATE_LABEL_912',parts:[{title:'작업 PRIVATE_LABEL_912 안내',quote,parent:-1,mark:'none',comment:''}]},
      graph:{steps:[{actor:'PRIVATE_ROLE_1',title:'PRIVATE_STAGE_1',parts:[0]},{actor:'나',title:'종료',parts:[0]}],
        links:[{from:0,to:1,basis:0,label:'PRIVATE_LABEL_912'}]}});
    else finish({reply:'답',understanding:'개요',ideas:[],outline:{title:mode==='echo'?quote:'시설',
      parts:[{title:mode==='echo'?quote:'온실',quote:mode==='error'?'없는 구절':quote,parent:-1,mark:'none',comment:''}]}});
    await setImmediate();
    const turn=(await request<BrainState>(brain,undefined,true)).turns[0];
    assert.equal(turn.status,mode==='cancel'?'canceled':mode==='error'?'error':'done');
    assert.equal(turn.text,text);
    if(mode==='label')assert.equal(turn.graph?.links[0].label,'PRIVATE_LABEL_912');
    if(turn.status==='done')assert.equal(turn.outline!.parts[0].quote,quote);
    if(mode==='label'){
      const first=(await request<{doc:FlowDoc}>(path)).doc;
      const draft=editableMap(first,boardSource([turn]));
      const group=draft.doc.nodes.find(n=>n.stageRef?.step===0)!;
      assert.equal(group.title,'PRIVATE_STAGE_1');
      assert.doesNotMatch(JSON.stringify(draft.ops),/PRIVATE_LABEL_912|PRIVATE_STAGE_1|PRIVATE_ROLE_1/);
      // Also exercise an older client carrying full words through the first edit.
      const ops=[...draft.ops,{op:'node.update',id:group.id,set:{collapsed:false}},
        {op:'node.update',id:group.id,set:{role:group.role,title:group.title,outputs:[{id:'link_0',label:'PRIVATE_LABEL_912'}]}},
        {op:'edge.update',id:draft.doc.edges.find(e=>e.branchRef)!.id,set:{label:'PRIVATE_LABEL_912'}}];
      const watcher=new WebSocket(origin.replace('http:','ws:')+'/ws');
      t.after(()=>watcher.terminate());
      const receive=async()=>String((await once(watcher,'message',{signal:AbortSignal.timeout(2500)}))[0]);
      await once(watcher,'open');
      const started=receive();
      watcher.send(JSON.stringify({type:'hello',flow_id:doc.flow.id,actor:'audit',observer:true}));
      assert.equal(JSON.parse(await started).type,'snapshot');
      const next=receive();
      const {doc:saved}=await request<{doc:FlowDoc}>(path+'/ops',{ops,base_rev:first.flow.rev},true);
      const broadcast=await next;
      assert.equal(JSON.parse(broadcast).type,'ops');
      assert.doesNotMatch(broadcast,/PRIVATE_LABEL_912|PRIVATE_STAGE_1|PRIVATE_ROLE_1/);
      watcher.close();
      await checkPublic();
      assert.equal(saved.edges.length,draft.doc.edges.length);
      const view=boardCaptions(saved,[turn]);
      assert.equal(view.nodes.find(n=>n.id===group.id)?.title,'PRIVATE_STAGE_1');
      assert.equal(view.nodes.find(n=>n.id===group.id)?.outputs?.[0].label,'PRIVATE_LABEL_912');
      assert.equal(view.edges.find(e=>e.branchRef)?.label,'PRIVATE_LABEL_912');
      assert.doesNotMatch(JSON.stringify(boardCaptions(view,[turn],false)),/PRIVATE_LABEL_912|PRIVATE_STAGE_1|PRIVATE_ROLE_1/);
      await request(path+'/room',{},true);
      const grant=await request<{token:string}>(path+'/room/members',{name:'공유검사'},true);
      for(const location of [path,path+'/oplog?since=-1']){
        const response=await fetch(origin+'/api'+location,{headers:{'x-editor-token':grant.token}});
        assert.equal(response.status,200);
        assert.doesNotMatch(await response.text(),/PRIVATE_LABEL_912|PRIVATE_STAGE_1|PRIVATE_ROLE_1/);
      }
      return;
    }
    await checkPublic();
  });
}

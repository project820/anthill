import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './app.ts';

test('등록 목록은 읽기 전용이며 두 창에서 동시에 연결해도 기본 보드는 하나다', async t=>{
  const home=await realpath(await mkdtemp(join(tmpdir(),'anthill-chooser-')));
  const path=join(home,'프로젝트');
  await mkdir(path);
  await writeFile(join(home,'.claude.json'),JSON.stringify({projects:{[path]:{}}}));
  const app=createApp({listModels:async()=>[],dataDir:join(home,'data'),activityHome:home,humanToken:'fixture'});
  t.after(()=>app.close());
  const url=await app.listen(0,'127.0.0.1');
  async function request(route:string,body?:object,human=true){
    const r=await fetch(url+'/api/'+route,{method:body?'POST':'GET',body:body && JSON.stringify(body),
      headers:{'content-type':'application/json',...(human?{'x-human-token':'fixture'}:{})}});
    return {status:r.status,data:await r.json()};
  }
  const connect=()=>request('projects/connect',{path,name:'조사'});
  assert.equal((await request('projects/catalog',undefined,false)).status,403);
  assert.equal((await request('projects/connect',{path},false)).status,403);
  assert.equal((await request('projects/catalog')).data.candidates[0].path,path);
  assert.deepEqual((await request('projects')).data.projects,[]);
  const initial=(await request('flows')).data.flows.length;
  assert.equal((await request('projects/connect',{path:join(home,'gone')})).status,400);
  assert.equal((await request('flows')).data.flows.length,initial);
  const [a,b]=await Promise.all([connect(),connect()]);
  assert.equal(a.status,200);
  assert.equal(a.data.flow.id,b.data.flow.id);
  assert.equal(a.data.flow.title,'조사');
  assert.equal((await request('flows')).data.flows.length,initial+1);
  assert.equal((await request('project-board',{cwd:path})).data.flow_id,a.data.flow.id);
  const extra=await request('projects/connect',{path,board:{title:'두 번째 보드',mode:'concept'}});
  assert.equal(extra.data.flow.mode,'concept');
  assert.equal((await connect()).data.flow.id,a.data.flow.id);
  assert.equal((await request('projects')).data.projects[0].links.length,2);
  assert.equal((await request('project-board',{cwd:path})).data.flow_id,a.data.flow.id);
});

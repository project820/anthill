import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { appLocales, tr, type ModelCatalog } from '@aflow/core';
import { withLocale } from './language.ts';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    const modules: Record<string,string> = {'./process.ts':'process','./models.ts':'models','./images.ts':'images'};
    const name = /\/(?:connections|hosts)\.ts$/.test(context.parentURL ?? '') && modules[specifier];
    return name ? {url:'test:connections-'+name,shortCircuit:true} : next(specifier,context);
  },
  load(url,context,next) {
    if(url === 'test:connections-process') return {
      format:'module',shortCircuit:true,
      source:'export const childEnvironment = () => ({}); export const runProcess = (...args) => globalThis.fixtureConnectionProcess(...args);',
    };
    if(url === 'test:connections-models') return {
      format:'module',shortCircuit:true,source:'export const askOpenCodex = async () => ({ models: [{id:"fixture-model"}] });',
    };
    if(url === 'test:connections-images') return {
      format:'module',shortCircuit:true,source:'export const engineState = async () => ({ installed:false, ready:false });',
    };
    return next(url,context);
  },
});
const { connections,register } = await import('./connections.ts').finally(()=>hooks.deregister());

const options = {
  root:'/local fixture',
  address:'http://localhost:4848',
  proxyUrl:'http://localhost:10100/v1',
  models:async():Promise<ModelCatalog>=>({
    harnesses:{codex:{models:[],source:'cli',installed:true},claude:{models:[],installed:true},grok:{models:[],installed:false}},
    efforts:[],gateway:'cli',
  }),
};
const result = (stdout = '', code = 0, started = true) => ({stdout,stderr:'',code,started});

test('동적 오류만 요청 언어를 따르고 정적 오류는 원문 키로 남긴다', async t=>{
  Object.defineProperty(globalThis,'fixtureConnectionProcess',{configurable:true,value:async()=>result('',1,false)});
  t.after(()=>Reflect.deleteProperty(globalThis,'fixtureConnectionProcess'));
  const dynamic='{0}가 설치되어 있지 않습니다.';
  const fixed='공유를 켠 뒤에는 초대 키가 필요합니다. 연결 점검에 나온 명령으로 등록하세요.';
  for(const locale of appLocales){
    const expected=tr(locale,dynamic,'Claude Code');
    if(locale!=='ko') assert.notEqual(expected,'Claude Code가 설치되어 있지 않습니다.');
    await assert.rejects(withLocale(locale,()=>register('claude',options)),{status:409,message:expected});
    await assert.rejects(withLocale(locale,()=>register('claude',{...options,locked:true})),{status:409,message:fixed});
  }
});

test('연결 상태가 같으면 표시 언어와 관계없이 안내 명령은 동일하다', async t=>{
  const launcher=fileURLToPath(new URL('../../../scripts/aflow-mcp',import.meta.url));
  Object.defineProperty(globalThis,'fixtureConnectionProcess',{configurable:true,value:async([exe,...args]:string[])=>{
    if(args[0]==='--version')return result('1.2.3');
    if(args[0]==='inspect')return result('{"mcpServers":[]}');
    if(args[0]==='login')return result('Logged in');
    if(args[0]==='auth')return result('{"loggedIn":true}');
    if(args[0]==='mcp' && args[1]==='get')return exe==='codex'
      ? result(JSON.stringify({transport:{command:launcher,env:{AFLOW_URL:'http://localhost:4848'}}})) : result('Command: '+launcher+'\nAFLOW_URL=http://localhost:4848');
    assert.fail('unexpected process invocation '+[exe,...args].join(' '));
  }});
  t.after(()=>Reflect.deleteProperty(globalThis,'fixtureConnectionProcess'));
  const make = (locale: typeof appLocales[number]) => withLocale(locale,()=>connections({...options,locked:true}));
  const a=await make('ko'),b=await make('fr');
  assert.deepEqual(a,b);
  assert.equal(a.proxy.address,'http://localhost:10100');
  assert.equal(a.byHand?.codex,"codex mcp remove agentic-flow && codex mcp add agentic-flow --env AFLOW_ACTOR=codex --env AFLOW_EDITOR_TOKEN=YOUR_KEY -- '/local fixture/scripts/aflow-mcp'");
  assert.equal(a.byHand?.claude,"claude mcp remove --scope user agentic-flow && claude mcp add --scope user agentic-flow -e AFLOW_ACTOR=claude -e AFLOW_EDITOR_TOKEN=YOUR_KEY -- '/local fixture/scripts/aflow-mcp'");
});

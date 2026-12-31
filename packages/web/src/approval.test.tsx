/** @jsxRuntime automatic */
import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {renderToStaticMarkup} from 'react-dom/server';
import {appLocales,confirmLabel,tr,type ConfirmAbout,type ConfirmAsk,type ConfirmState,type ConfirmWay,type Connections} from '@aflow/core';
import messages from '../../core/src/locales/approval-ui.ts';
import {ApprovalRow,ApprovalSheet,approvalTitle} from './Approval.tsx';
import {ApiError,makeApi} from './api.ts';
import {ConfirmationCancelled,deviceChoice,expanded,shownCommand,usableWays} from './confirmation.ts';
import {creationOptions,decodeBytes,encodeBytes} from './approvalPasskey.ts';
import {ConversationTools,reachText} from './ConnectionCheck.tsx';
import {Help} from './Help.tsx';
import {getAppLocale,setAppLocale} from './i18n.ts';

const local:ConfirmWay={device:'here',kind:'mac',name:'Book',online:true,here:true};
const other:ConfirmWay={device:'away',kind:'mac',name:'Studio',online:true};
const phone:ConfirmWay={device:'phone',kind:'passkey',name:'Phone',online:true,credential:'-_8'};
const share:ConfirmAbout={kind:'share',board:'Summer',flow:'private-flow'};
const task:ConfirmAbout={kind:'command',flow:'private-flow',run:'private-run',node:'private-node',visit:1,rev:1,board:'Demo',
  step:'Print',machine:'private-machine',mac:'Studio',hash:'private-hash',line:'echo hi',folder:'/test',always:false};
const ask=(id:string,about:ConfirmAbout=share,ways=[local]):ConfirmAsk=>({id,until:1,challenge:'Aw',ways,about});
const refused=(confirm:unknown)=>Response.json({error:'check',confirm},{status:403});
const ok=()=>Response.json({ok:true});
const client=()=>makeApi({actor:'test',token:'example',desktop:true});
type Call={path:string;method:string;headers:Headers;body?:string;signal:AbortSignal};
function fake(t:TestContext,reply:(call:Call)=>Response|Promise<Response>){
  const calls:Call[]=[];
  t.mock.method(globalThis,'fetch',async (url:string,options:RequestInit)=>{
    const call={path:url.slice(4),method:options.method!,headers:new Headers(options.headers),body:options.body as string|undefined,signal:options.signal!};
    calls.push(call);
    return reply(call);
  });
  return calls;
}

test('Only usable ways are offered in local, remote, phone order',()=>{
  const ways=[phone,{...other,online:false},{...phone,credential:undefined},other,local];
  assert.deepEqual(usableWays(ways,true),[local,other,phone]);
  assert.deepEqual(usableWays(ways,false),[local,other]);
  assert.equal(ways[0],phone);
});
test('A pass is page-local, sent on later requests and forgotten on logout',async t=>{
  const api=client();
  let first=true;
  const calls=fake(t,({path,headers})=>{
    if(path.endsWith('/confirm')&&first){first=false;return refused(ask('q_first',{kind:'pass'}));}
    if(headers.has('x-anthill-confirm'))return Response.json({run:{}},{headers:{'x-anthill-pass':'receipt'}});
    return ok();
  });
  await Promise.all([api.confirm('r','n','done',1),api.confirm('r','n','failed',2)]);
  await api.listFlows();
  await client().listFlows();
  await api.signOut();await api.listFlows();
  assert.deepEqual(calls.slice(0,4).map(c=>c.path),['/runs/r/steps/n/confirm','/confirm/asks/q_first/mac','/runs/r/steps/n/confirm','/runs/r/steps/n/confirm']);
  assert.equal(calls[1].body,JSON.stringify({device:'here'}));
  assert.equal(calls[0].body,calls[2].body);
  assert.deepEqual(calls.map(c=>c.headers.get('x-anthill-confirm')),[null,null,'q_first',null,null,null,null,null]);
  assert.deepEqual(calls.slice(3).map(c=>c.headers.get('x-anthill-pass')),['receipt','receipt',null,'receipt',null]);
});
test('Replacement questions repeat the same payload with a new id, up to three answers',async t=>{
  const api=client();
  let count=0;
  const calls=fake(t,({path})=>path.endsWith('/decide')?refused(ask('q_'+(++count),task)):ok());
  await assert.rejects(api.decide('r','n','approved',task.hash,1,true,'note',{argv:['echo','hi'],cwd:'/test'}),/다시 시작/);
  const attempts=calls.filter(c=>c.path.endsWith('/decide'));
  assert.deepEqual(attempts.map(c=>c.headers.get('x-anthill-confirm')),[null,'q_1','q_2','q_3']);
  assert.equal(new Set(attempts.map(c=>c.body)).size,1);
  assert.ok(!attempts[0].body!.includes('argv'));
  assert.equal(calls.filter(c=>c.path.endsWith('/mac')).length,3);
  assert.equal(calls.at(-1)?.method,'DELETE');
  assert.equal(api.confirmations.snapshot(),undefined);
});
test('A cancelled Mac request is aborted and withdrawn before a queued action starts',async t=>{
  const api=client(),flow=api.confirmations;
  const calls=fake(t,({path,signal})=>{
    if(path.endsWith('/room'))return refused(ask('q_cancel'));
    if(path.endsWith('/mac'))return new Promise<Response>((_,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason));
      queueMicrotask(()=>flow.cancel());
    });
    return ok();
  });
  const first=api.startSharing('f'),next=api.issueMember('f','Jane');
  await assert.rejects(first,ConfirmationCancelled);await next;
  assert.ok(calls[1].signal.aborted);
  assert.deepEqual(calls.map(c=>c.method+' '+c.path),['POST /flows/f/room','POST /confirm/asks/q_cancel/mac','DELETE /confirm/asks/q_cancel','POST /flows/f/room/members']);
  assert.equal(flow.snapshot(),undefined);
});
test('An ordinary 403 stays an error, and a coded failure keeps its reason',async t=>{
  const api=client();
  fake(t,()=>Response.json({error:'access denied',code:'missing'},{status:403}));
  await assert.rejects(api.enableRoom('a'),e=>e instanceof ApiError&&e.code==='missing'&&e.message==='access denied'&&e.status===403);
  assert.equal(api.confirmations.snapshot(),undefined);
});
test('Switching Macs withdraws the first question and waits on the chosen Mac',async t=>{
  const api=client(),flow=api.confirmations;
  let n=0;
  const calls=fake(t,({path,headers,signal})=>{
    if(path.endsWith('/room')&&!headers.has('x-anthill-confirm'))return refused(ask('q_'+ ++n,share,[other,local]));
    if(path==='/confirm/asks/q_1/mac')return new Promise<Response>((_,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason));
      queueMicrotask(()=>flow.act(true));
    });
    return ok();
  });
  await api.enableRoom('b');
  assert.deepEqual(calls.filter(c=>c.path.endsWith('/mac')).map(c=>JSON.parse(c.body!).device),['here','away']);
  assert.equal(calls[2].method,'DELETE');
  assert.equal(calls.at(-1)?.headers.get('x-anthill-confirm'),'q_2');
});
const mac:ConfirmState={add:'first',devices:[],here:{machine:'server',name:'Book',can:true},passkey:false};
test('Going back and forth between devices never uses up the replacements',async t=>{
  const api=client(),flow=api.confirmations;
  let n=0;
  const calls=fake(t,({path,headers,signal})=>{
    if(path.endsWith('/room')&&!headers.has('x-anthill-confirm'))return refused(ask('q_'+ ++n,share,[other,local]));
    if(path.endsWith('/mac')&&n<6)return new Promise<Response>((_,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason));
      queueMicrotask(()=>flow.act(true));
    });
    return ok();
  });
  await api.enableRoom('b');
  assert.equal(calls.at(-1)?.headers.get('x-anthill-confirm'),'q_6');
});
test('Enrollment on the original approval keeps the dialog up through the next question',async t=>{
  const api=client(),flow=api.confirmations,phases:string[]=[];
  flow.subscribe(()=>{
    const prompt=flow.snapshot();phases.push(prompt?.phase??'closed');
    if(prompt?.phase==='enroll')queueMicrotask(()=>flow.act());
  });
  let added=false;
  const calls=fake(t,({path,headers})=>{
    if(path==='/confirm')return Response.json(mac);
    if(path==='/confirm/devices'){added=true;return Response.json({device:local});}
    if(path.endsWith('/allow')&&!headers.has('x-anthill-confirm'))return refused(added?ask('q_after'):{needs:'device'});
    return ok();
  });
  await api.allowAutomation('a','n','hash',true);
  assert.equal(calls[2].body,'{"kind":"mac"}');
  assert.equal(calls.at(-1)?.headers.get('x-anthill-confirm'),'q_after');
  assert.deepEqual(phases.filter(p=>p==='closed'||p==='enroll'),['enroll','closed']);
  assert.ok(phases.includes('waiting'));
});
test('The first device follows the server window and browser capabilities',()=>{
  assert.equal(deviceChoice(mac,false,false),'mac');
  assert.equal(deviceChoice({...mac,here:{...mac.here!,can:false}},false,false),'old');
  assert.equal(deviceChoice({...mac,add:'closed'},false,true),'closed');
  assert.equal(deviceChoice({...mac,here:undefined},false,true),'elsewhere');
  assert.equal(deviceChoice({...mac,here:undefined,passkey:true},true,true),'passkey');
  assert.equal(deviceChoice({...mac,here:undefined,passkey:true},true,false),'unsupported');
});
test('Long command, working directory and special characters come only from matching run data',()=>{
  const shown=shownCommand(task.hash,{argv:['echo','hi there','a"b','', 'x'.repeat(280)+'\n\u202eEND'],cwd:'/test/'+'a'.repeat(225)})!;
  const about={...task,line:confirmLabel(shown.line),folder:confirmLabel(shown.folder!)};
  const result=expanded(about,shown);
  assert.ok(result.kind==='command');
  assert.ok(result.line.startsWith('echo "hi there" "a\\"b" ""'));
  assert.ok(result.line.includes('\\u{a}\\u{202e}END'));
  assert.equal(result.folder,shown.folder);
  assert.equal(expanded(about,{...shown,hash:'other'}),about);
  assert.equal(expanded(about,{...shown,line:'something else'}),about);
});

test('Phone creation and touch response send base64url only and use the exact server bytes',async t=>{
  const api=client(),flow=api.confirmations;
  const creation={id:'registration',challenge:'Aw',rp:{name:'Anthill',id:'test.invalid'},user:{id:'AQ',name:'Anthill',displayName:'Anthill'},exclude:['-_8']};
  assert.equal(encodeBytes(decodeBytes('-_8')),'-_8');
  const options=creationOptions(creation);
  assert.deepEqual(options.authenticatorSelection,{authenticatorAttachment:'platform',userVerification:'required',residentKey:'preferred'});
  assert.deepEqual(options.pubKeyCredParams,[{type:'public-key',alg:-7}]);
  assert.deepEqual(options.excludeCredentials?.[0].id,decodeBytes('-_8'));
  assert.equal(options.attestation,'none');
  let gets=0,creates=0;
  const credentials={
    async create(){creates++;return {rawId:decodeBytes('AQ'),response:{clientDataJSON:decodeBytes('Ag'),getPublicKey:()=>decodeBytes('Aw'),getPublicKeyAlgorithm:()=>-7,getAuthenticatorData:()=>decodeBytes('BA')}};},
    async get(){gets++;return {rawId:decodeBytes('-_8'),response:{clientDataJSON:decodeBytes('BQ'),authenticatorData:decodeBytes('Bg'),signature:decodeBytes('Bw')}};},
  };
  for(const [key,value] of Object.entries({navigator:{userAgent:'iPhone',platform:'iPhone',credentials},PublicKeyCredential:class{}})){
    const previous=Object.getOwnPropertyDescriptor(globalThis,key);
    t.after(()=>{if(previous)Object.defineProperty(globalThis,key,previous);else Reflect.deleteProperty(globalThis,key);});
    Object.defineProperty(globalThis,key,{value,configurable:true});
  }
  flow.subscribe(()=>{if(flow.snapshot()?.phase==='tap')queueMicrotask(()=>flow.act());});
  const calls=fake(t,({path,headers})=>{
    if(path==='/confirm/devices')return Response.json({creation});
    if(path.endsWith('/finish'))return headers.has('x-anthill-confirm')?Response.json({device:{id:'just-added'}}):refused(ask('q_phone',{kind:'device.add',device:'passkey',name:'Phone'},[phone]));
    if(path==='/confirm')return Response.json({devices:[{id:'just-added',kind:'passkey'},{id:'another',kind:'passkey'}]});
    return ok();
  });
  await flow.enroll({devices:[],add:'known',passkey:true});
  assert.equal(creates,1);assert.equal(gets,1);
  assert.deepEqual(JSON.parse(calls[1].body!),{id:'registration',credential:'AQ',algorithm:-7,publicKey:'Aw',authenticatorData:'BA',clientDataJSON:'Ag'});
  assert.deepEqual(JSON.parse(calls[2].body!),{credential:'-_8',clientDataJSON:'BQ',authenticatorData:'Bg',signature:'Bw'});
  assert.equal(calls[1].body,calls[3].body);
  assert.equal(calls[3].headers.get('x-anthill-confirm'),'q_phone');
  assert.deepEqual((await flow.state()).devices.map(d=>d.here),[true,undefined]);
});
test('Seven locales show the object, enrollment, retry, menu and help without private fields',t=>{
  const saved=getAppLocale();t.after(()=>setAppLocale(saved));
  const flow=client().confirmations;
  for(const locale of appLocales){
    setAppLocale(locale);
    for(const key of Object.keys(messages))if(locale!=='ko')assert.notEqual(tr(locale,key),key);
    const sheet=renderToStaticMarkup(<ApprovalSheet flow={flow} prompt={{phase:'failed',code:'tools',about:task}}/>);
    assert.match(sheet,/echo hi/);assert.match(sheet,/\/test · Studio/);assert.match(sheet,/xcode-select --install/);
    assert.doesNotMatch(sheet,/private-|서명|자격|인증|챌린지/);
    assert.ok(sheet.includes(approvalTitle(task)));
    const closed=renderToStaticMarkup(<ApprovalSheet flow={flow} prompt={{phase:'enroll',state:{...mac,add:'closed'}}}/>);
    assert.match(closed,/anthill confirm open/);
    const row=renderToStaticMarkup(<ApprovalRow device={{id:'private-id',name:'Book',kind:'mac',added_at:'2026-10-15T00:00:00Z',here:true}} busy={false} remove={()=>{}}/>);
    assert.ok(row.includes(tr(locale,'이 기기')));assert.match(row,/role="menuitem"/);
    assert.doesNotMatch(row,/private-id/);
    const help=renderToStaticMarkup(<Help api={client()} tab="can" close={()=>{}} start={async()=>{}}/>);
    const extra=help.match(/class="approval-help">(.+?)<\/p>/)?.[1];
    assert.ok(extra&&extra.includes('15')&&extra.includes('12'));
    if(locale!=='ko')assert.doesNotMatch(row+sheet+closed+extra,/[가-힣]/);
  }
});
test('Conversation setup distinguishes the two Macs and keeps a custom skill',t=>{
  const saved=getAppLocale();t.after(()=>setAppLocale(saved));
  const host={installed:true,signedIn:true,tools:'ready' as const,skill:'ready' as const};
  const found:Connections={codex:host,claude:{...host,skill:'other'},grok:{...host,ready:true,skill:'old'},proxy:{ready:false,grok:false,models:0}};
  for(const locale of appLocales){
    setAppLocale(locale);
    assert.equal(reachText({...host,skill:'none'}).add,true);
    assert.equal(reachText({...host,skill:'old'}).add,true);
    // Their own skill stays as it is, and the tools can still be added next to it.
    assert.equal(reachText({...host,skill:'other',tools:'none'}).add,true);
    assert.ok(!reachText({...host,skill:'other'}).add);
    const own=reachText({...host,tools:'other'});
    assert.deepEqual([own.tone,!!own.add,!!own.byHand],['unsure',false,false]);
    assert.match(reachText({...host,tools:'off'},false,'Grok Build').text,/Grok Build/);
    const text=renderToStaticMarkup(<ConversationTools found={found} server="Studio" other="Book" add={()=>{}}/>);
    for(const word of ['Studio','Book','anthill setup','Codex','Claude Code','Grok Build'])assert.ok(text.includes(word));
    assert.equal(text.match(/class="primary"/g)?.length,1);
    if(locale!=='ko')assert.doesNotMatch(text,/[가-힣]/);
  }
});

test('A native cancellation withdraws its question without surfacing a red error',async t=>{
  const api=client();
  const calls=fake(t,({path})=>path.endsWith('/members')?refused(ask('q_invite',{kind:'invite',flow:'f',name:'Jane',board:'Summer'})):
    path.endsWith('/mac')?Response.json({code:'cancelled',error:'native cancel'},{status:409}):ok());
  await assert.rejects(api.issueMember('f','Jane'),ConfirmationCancelled);
  assert.equal(calls.at(-1)?.method,'DELETE');
  assert.equal(calls.at(-1)?.path,'/confirm/asks/q_invite');
  assert.equal(api.confirmations.snapshot(),undefined);
});
test('Retry stays with the same question and removal repeats DELETE only after confirmation',async t=>{
  const flow=client().confirmations,errors:string[]=[];
  let failed=false;
  const calls=fake(t,({path,headers})=>{
    if(path.startsWith('/confirm/devices/')&&!headers.has('x-anthill-confirm'))return refused(ask('q_device',{kind:'device.remove',id:'d/1',name:'Book'}));
    if(path.endsWith('/mac')&&!failed){failed=true;return Response.json({code:'tools',error:'install'},{status:409});}
    return ok();
  });
  flow.subscribe(()=>{
    const prompt=flow.snapshot();
    if(prompt?.phase==='failed'){errors.push(prompt.code!);queueMicrotask(()=>flow.act());}
  });
  await flow.remove('d/1');
  assert.deepEqual(errors,['tools']);
  assert.deepEqual(calls.map(c=>c.method+' '+c.path),['DELETE /confirm/devices/d%2F1','POST /confirm/asks/q_device/mac','POST /confirm/asks/q_device/mac','DELETE /confirm/devices/d%2F1']);
  assert.equal(calls.at(-1)?.headers.get('x-anthill-confirm'),'q_device');
});
test('Closing the page clears the active dialog and discards queued work',async t=>{
  const api=client(),flow=api.confirmations;
  const calls=fake(t,({path})=>path.endsWith('/room')?refused(ask('q_offline',share,[])):ok());
  flow.subscribe(()=>{if(flow.snapshot()?.offline)queueMicrotask(flow.clear);});
  const pending=api.enableRoom('f'),queued=api.confirm('r','n','done',1);
  await Promise.all([assert.rejects(pending,ConfirmationCancelled),assert.rejects(queued,ConfirmationCancelled)]);
  assert.deepEqual(calls.map(c=>c.path),['/flows/f/room','/confirm/asks/q_offline']);
  assert.equal(flow.snapshot(),undefined);
});
test('A locked server keeps its Grok command, including the editor placeholder',async t=>{
  const host={installed:true,signedIn:true,tools:'ready' as const,skill:'ready' as const};
  const found:Connections={codex:host,claude:{...host,skill:'old'},grok:{...host,ready:true,tools:'none'},proxy:{ready:false,grok:false,models:0},
    byHand:{codex:'c',claude:'a',grok:'grok mcp add --scope user -e AFLOW_EDITOR_TOKEN=YOUR_KEY agentic-flow'}};
  const text=renderToStaticMarkup(<ConversationTools found={found} server="Studio" add={()=>{}}/>);
  assert.match(text,/grok mcp add --scope user -e AFLOW_EDITOR_TOKEN=YOUR_KEY/);
  assert.match(text,/anthill setup --host claude/);
  assert.doesNotMatch(text,/class="primary"/);
  const api=client(),calls=fake(t,()=>Response.json(found));
  await api.connectTools('grok');
  assert.equal(calls[0].path,'/connections');
  assert.equal(calls[0].body,'{"agent":"grok"}');
});

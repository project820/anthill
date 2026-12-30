/** @jsxRuntime automatic */
/// <reference types="node" />
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {renderToStaticMarkup} from 'react-dom/server';
import {ALL_DAYS,LAST_DAY,WORK_DAYS,appLocales,languageNames,tr,type AutomationGate,type AutomationView,type RunDetail} from '@aflow/core';
import {automationCounts,clockText,duration,historyText,notice,repeatFor} from './automationText.ts';
import {makeApi} from './api.ts';
import {AutomationMenu,Automations,Gate,pickedUp,watchAutomations} from './Automations.tsx';
import {receiveAutomationOpen,unsavedAutomation} from './automationNotification.ts';
import {boardPaste} from './boardPaste.ts';
import {boardReturn,canPopBoard} from './boardNavigation.ts';
import {createDrafts} from './roomDrafts.ts';
import {boardRun,finishedInView} from './RunPlayback.ts';
import {whenMeasured} from './flowDisplay.ts';
import {unsavedReply} from './Runs.tsx';
import {AutomationForm,type FormMemory} from './AutomationForm.tsx';
import {getAppLocale,setAppLocale} from './i18n.ts';

const zone='Asia/Seoul',now=Date.parse('2026-12-31T14:59:00Z');
const sample:AutomationView={id:'a',flow_id:'board',title:'견적서 비교표',owner:'test',zone,enabled:true,inputs:{},notify_done:false,
  trigger:{kind:'time',schedule:{every:'week',days:ALL_DAYS,at:'07:00'}},created_at:'',updated_at:'',armed_at:'',next_at:null,
  steps:['읽기','확인'],state:'waiting',recent:['done','skipped','failed'],note:'‘확인’ 단계'};

test('알림 수는 사람을 기다리는 것과 켜진 것의 문제만 세고, 돌고 있는 실행만 맥박을 낸다',()=>{
  const rows:AutomationView[]=[sample,{...sample,state:'failed'},{...sample,enabled:false},{...sample,state:'failed',enabled:false},{...sample,state:'done',problem:'폴더를 찾을 수 없습니다.'},{...sample,state:'running',enabled:false}];
  assert.deepEqual(automationCounts(rows),{need:4,live:1,on:3});
  const menu=renderToStaticMarkup(<AutomationMenu rows={rows} active open={()=>{}}/>);
  assert.match(menu,/aria-current="page"/);assert.match(menu,/data-state="running"/);assert.match(menu,/>4<\/b>/);
  assert.doesNotMatch(renderToStaticMarkup(<AutomationMenu rows={[sample]} active={false} open={()=>{}}/>),/data-state="running"/);
});

test('한국 시각으로 연말 자정을 구분하고, 지연된 실행의 예정 시각과 이유도 남긴다',()=>{
  assert.equal(clockText(now,zone,now),'오늘 23:59');
  assert.equal(clockText(now+60000,zone,now),'내일 00:00');
  assert.equal(clockText(now-3*86400000,zone,now),'12월 28일 23:59');
  assert.equal(duration(84),'1분 24초');
  assert.match(historyText({id:2,state:'done',at:'2026-12-31T14:59:00Z',due:'2026-12-31T13:00:00Z',seconds:84,note:'절전 해제'},zone,now),/오늘 22:00 예정.*1분 24초.*절전 해제/);
  assert.match(notice({...sample,state:'running',progress:{started_at:'',run_id:'r',at:2,of:2,title:'확인'}}),/2\/2 확인/);
});

test('편집할 때 매일·평일·요일 선택·말일이 섞이지 않는다',()=>{
  assert.equal(repeatFor({every:'week',days:ALL_DAYS,at:'12:00'}),'daily');
  assert.equal(repeatFor({every:'week',days:WORK_DAYS,at:'12:00'}),'weekdays');
  assert.equal(repeatFor({every:'week',days:[1,3],at:'12:00'}),'week');
  assert.equal(repeatFor({every:'month',day:LAST_DAY,at:'12:00'}),'month');
});

test('자동화 API는 식별자를 인코딩하고 읽은 해시와 승인 여부만 전달한다',async t=>{
  const calls:{url:string;method?:string;body?:unknown}[]=[];
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    calls.push({url,method:init.method,body:init.body?JSON.parse(String(init.body)):undefined});
    return Response.json({});
  });
  const api=makeApi({actor:'test',token:'',desktop:true});
  await api.listAutomations();await api.getAutomation('a/b');await api.allowAutomation('a/b','n','shown',true);
  await api.changeAutomation('a',{enabled:false});await api.runAutomation('a');await api.stopAutomation('a','r');await api.deleteAutomation('a');
  await api.runAutomation('a',2);
  assert.deepEqual(calls.map(x=>x.method+' '+x.url),['GET /api/automations','GET /api/automations/a%2Fb','POST /api/automations/a%2Fb/allow','POST /api/automations/a','POST /api/automations/a/run','POST /api/automations/a/stop','DELETE /api/automations/a','POST /api/automations/a/run']);
  assert.deepEqual(calls[2].body,{node_id:'n',hash:'shown',allow:true});assert.deepEqual(calls[3].body,{enabled:false});
  assert.deepEqual(calls[4].body,{});assert.deepEqual(calls[5].body,{run_id:'r'});assert.deepEqual(calls[7].body,{again:2});
});

test('처음에는 세 가지 조건을 보여 주고, 알림 주소는 해당 줄을 펼친다',()=>{
  const draw=(rows:AutomationView[])=>renderToStaticMarkup(<Automations api={makeApi({actor:'test',token:''})} flows={[]} owner={false}
    rows={rows} error="" refresh={()=>{}} back={()=>{}} openRun={()=>{}} expanded="a" expand={()=>{}}/>);
  const empty=draw([]);
  for(const word of ['정한 시각이 되면','폴더에 새 파일이 오면','다른 보드가 끝나면'])assert.ok(empty.includes(word));
  const html=draw([sample]);
  for(const word of ['ah-flowlist','매일 07:00','견적서 비교표','승인 기다림','확인하기','aria-expanded="true"'])assert.ok(html.includes(word));
});

test('자동화는 맡은 Mac의 이름과 상태를 표시하고 꺼져 연기된 이유를 알린다',()=>{
  const row={...sample,machine:{id:'lab',name:'실험실',online:false,waits:true}};
  const draw=(rows:AutomationView[])=>renderToStaticMarkup(<Automations api={makeApi({actor:'test',token:''})} flows={[]} owner={false}
    rows={rows} error="" refresh={()=>{}} back={()=>{}} openRun={()=>{}} expanded="" expand={()=>{}}/>);
  assert.match(draw([row]),/실험실 · 꺼짐/);
  assert.match(draw([row]),/실험실이 켜지면 시작합니다/);
  assert.doesNotMatch(draw([sample]),/켜지면 시작합니다/);
});

test('창이 가려지면 갱신을 멈추고 돌아올 때와 소켓 이벤트, 20초마다 다시 읽는다',()=>{
  const page=Object.assign(new EventTarget(),{hidden:false});
  let calls=0,tick:(()=>void)|undefined;
  const host=Object.assign(new EventTarget(),{
    setInterval(callback:TimerHandler,delay?:number){assert.equal(delay,20000);tick=callback as ()=>void;return 1;},
    clearInterval(){tick=undefined;},
  });
  const stop=watchAutomations(()=>calls++,page,host);
  assert.equal(calls,1);
  host.dispatchEvent(new Event('anthill-automations'));assert.equal(calls,2);
  tick?.();assert.equal(calls,3);
  page.hidden=true;page.dispatchEvent(new Event('visibilitychange'));
  host.dispatchEvent(new Event('anthill-automations'));assert.equal(calls,3);assert.equal(tick,undefined);
  page.hidden=false;page.dispatchEvent(new Event('visibilitychange'));assert.equal(calls,4);
  stop();host.dispatchEvent(new Event('anthill-automations'));assert.equal(calls,4);assert.equal(tick,undefined);
});

test('새 자동화는 시간대와 시작 조건을 그대로 보내고, 저장 오류는 한글로 받는다',async t=>{
  const body={flow_id:'board',zone,locale:'ja' as const,enabled:true,inputs:{person:'합성'},trigger:sample.trigger};
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    assert.equal(url,'/api/automations');assert.equal(init.method,'POST');assert.deepEqual(JSON.parse(String(init.body)),body);
    return Response.json({error:'보드를 먼저 고쳐 주세요.'},{status:400});
  });
  const api=makeApi({actor:'test',token:'',desktop:true});
  await assert.rejects(api.createAutomation(body),/보드를 먼저 고쳐 주세요/);
});

test('일곱 가지 시각 조건을 다시 열면 반복 설정과 실행할 보드를 그대로 보여 준다',()=>{
  const schedules=[
    {every:'week',days:ALL_DAYS,at:'09:00'}, {every:'week',days:WORK_DAYS,at:'12:15'},
    {every:'week',days:[1,3],at:'14:10'}, {every:'month',day:LAST_DAY,at:'18:00'},
    {every:'hour',minute:12}, {every:'minutes',minutes:30}, {every:'once',on:'2099-08-18',at:'19:20'},
  ] satisfies import('@aflow/core').AutomationSchedule[];
  for(const schedule of schedules){
    const edit:AutomationView={...sample,trigger:{kind:'time',schedule}};
    const html=renderToStaticMarkup(<Automations api={makeApi({actor:'test',token:''})} flows={[]} owner={false}
      rows={[edit]} error="" refresh={()=>{}} back={()=>{}} openRun={()=>{}} expanded="a" expand={()=>{}} start={{edit}}/>);
    assert.ok(html.includes('value="'+repeatFor(schedule)+'" selected=""'),schedule.every);
    assert.match(html,/다음 실행 · /);
    assert.match(html,/실행할 보드<select disabled=""/);
    if(schedule.every==='month')assert.match(html,/value="32" selected="">말일/);
    if(schedule.every==='week'&&schedule.days.length===2)assert.equal(html.match(/aria-pressed="true"/g)?.length,2);
  }
});

test('현재 실행 번호가 없으면 멈추기를 보여 주지 않는다',()=>{
  const draw=(row:AutomationView)=>renderToStaticMarkup(<Automations api={makeApi({actor:'test',token:''})}
    flows={[]} owner={false} rows={[row]} error="" refresh={()=>{}} back={()=>{}} openRun={()=>{}} expanded="a" expand={()=>{}}/>);
  assert.doesNotMatch(draw(sample),/멈추기/);
  assert.doesNotMatch(draw({...sample,state:'running'}),/멈추기/);
  for(const state of ['running','waiting'] as const){
    assert.match(draw({...sample,state,progress:{run_id:'r',started_at:new Date(now).toISOString(),at:1,of:2,title:'읽기'}}),/멈추기/);
  }
});

test('실패 당시 파일이 없으면 새 파일 없이 지금 실행한다고 안내한다',()=>{
  const draw=(row:AutomationView)=>renderToStaticMarkup(<Automations api={makeApi({actor:'test',token:''})}
    flows={[]} owner={false} rows={[row]} error="" refresh={()=>{}} back={()=>{}} openRun={()=>{}} expanded="a" expand={()=>{}}/>);
  const row={...sample,state:'failed',trigger:{kind:'folder',path:'/sample'}} satisfies AutomationView;
  assert.match(draw(row),/>지금 실행<\/button>/);
  assert.match(draw(row),/새 파일 없이 실행합니다/);
  assert.match(draw({...row,again:2}),/>다시 실행<\/button>/);
  assert.doesNotMatch(draw({...row,again:2}),/새 파일 없이 실행합니다/);
  const board={...row,trigger:{kind:'board',flow_id:'before'}} satisfies AutomationView;
  assert.match(draw(board),/>지금 실행<\/button>/);
  assert.match(draw({...board,again:2}),/>다시 실행<\/button>/);
});

test('알림 주소는 초안을 지키는 경로로만 열고 처리했는지 답한다',()=>{
  const calls:string[]=[],replies:boolean[]=[];
  let inAutomation=false,blocked=true,dirty=false;
  const port={postMessage:(value:boolean)=>replies.push(value),close:()=>{}};
  const send=(url:string)=>receiveAutomationOpen({data:{type:'anthill-open',url},ports:[port]},
    {inAutomation,unsaved:()=>dirty,show:id=>{calls.push('show:'+id);return !blocked;},expand:id=>calls.push('expand:'+id)});
  for(const url of ['https://same.test/?automation=a','//outside.test/?automation=a','/\\host','/?automation=a&board=b','/?automation=','/?automation=a#b','/?automation=a\n'])send(url);
  assert.deepEqual(calls,[]);assert.deepEqual(replies.splice(0),Array(7).fill(false));
  send('/?automation=a');blocked=false;send('/?automation=b');
  inAutomation=true;dirty=true;send('/?automation=c');dirty=false;send('/?automation=d');
  assert.deepEqual(calls,['show:a','show:b','expand:d']);
  assert.deepEqual(replies,[false,true,false,true]);
});

test('미리 허용할 명령의 폴더와 파일, 승인 다음의 외부 작업 전체를 보여 준다',()=>{
  const gate:AutomationGate={node_id:'n',title:'확인',kind:'command',external:false,state:'allowed',about:'node script.js',varies:[],cwd:'/some-folder',files:['/bin/node','/some-folder/script.js']};
  const draw=(gate:AutomationGate)=>renderToStaticMarkup(<Gate gate={gate} owner busy={false} allow={()=>{}}/>);
  assert.match(draw(gate),/node script.js.*작업 폴더.*\/some-folder.*확인한 파일.*\/bin\/node.*\/some-folder\/script.js/);
  const text='보낼 내용\n'.repeat(100);
  const approval=draw({...gate,kind:'approval',about:'변환 결과를 확인하세요.',then:[{title:'저장',kind:'agent',text:'결과 저장',external:false,agent:'claude',each:true,all:true,tools_deny:['Bash']},{title:'갈림길',kind:'decision',text:'',external:false,paths:[{when:'예',title:'보내기'}]},{title:'보내기',kind:'task',text,external:true}]});
  for(const word of ['변환 결과를 확인하세요.','허용하면 이어서 하는 일','저장','보내기','이어서 외부로 보냄','warning-text','<p>결과 저장</p>','전체 보기','<p>'+text+'</p>'])assert.ok(approval.includes(word));
  assert.ok(!approval.includes('외부로 보내는 단계'));
  assert.match(approval,/Claude · 목록의 항목마다 반복 · 앞 단계가 모두 끝나면 시작 · 막은 도구 Bash/);
  assert.match(approval,/‘예’이면 보내기/);
  assert.match(draw({...gate,state:'changed',changed:['프로그램 파일']}),/다시 멈추고 묻습니다 · 바뀐 곳 프로그램 파일.*지난 허용 지우기/);
  assert.match(draw({...gate,state:'ask',varies:['inputs.what']}),/항상 허용한 명령이 아니면 멈추고 묻습니다/);
  assert.match(draw({...gate,state:'ask',external:true,varies:['inputs.what']}),/매번 멈추고 묻습니다/);
  assert.match(draw({...gate,state:'changed',varies:['inputs.what'],changed:['명령']}),/허용한 뒤 바뀌었습니다\. 보드에서 항상 허용한 명령이 아니면 멈추고 묻습니다 · 바뀐 곳 명령/);
  assert.match(draw({...gate,state:'changed',external:true,varies:['inputs.what'],changed:['명령']}),/다시 멈추고 묻습니다 · 바뀐 곳 명령/);
  assert.match(draw({...gate,kind:'approval',show:['steps.a.output'],then:[{title:'합치기',kind:'agent',text:'',external:false,agent:'claude',all:true,from:['초안','표'],files:['목록.csv']}]}),/‘초안’, ‘표’ 다음 · Claude · 앞 단계가 모두 끝나면 시작 · 붙인 파일 목록\.csv.*승인할 때 보여 줄 값 · steps\.a\.output/);
  const changed={...gate,state:'changed',hash:'shown'} as const;
  assert.match(draw(changed),/role="switch"/);
  const guest=renderToStaticMarkup(<Gate gate={changed} owner={false} busy={false} allow={()=>assert.fail()}/>);
  assert.doesNotMatch(guest,/role="switch"|지난 허용 지우기/);
  const style=readFileSync(new URL('./automations.css',import.meta.url),'utf8');
  assert.match(style,/\.ah-gate pre\{[^}]*white-space:pre-wrap;overflow-wrap:anywhere/);
  assert.match(style,/-webkit-line-clamp:4/);
});

test('가려진 보드에서는 클립보드를 읽지 않고 보이는 보드는 긴 글과 파일을 받는다',()=>{
  let state='',text='가'.repeat(500),reads=0;
  const frame={closest:(selector:string)=>state&&selector.includes(state)?{}:null} as Pick<Element,'closest'>;
  const file=new File(['sample'],'sample.txt');
  const clipboard={target:null,clipboardData:{getData:()=>{reads++;return text;},files:[file]}} as unknown as ClipboardEvent;
  for(state of ['[hidden]','[inert]'])assert.equal(boardPaste(frame,clipboard),undefined);
  assert.equal(reads,0);
  state='';
  assert.deepEqual(boardPaste(frame,clipboard),{text});
  text='';
  assert.deepEqual(boardPaste(frame,clipboard),{files:[file]});
});

test('목록형의 최근 결과는 좁아도 별도 줄에 있고 기록이 없으면 표시하지 않는다',()=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=> 'table'}});
  try{
    const draw=(row:AutomationView)=>renderToStaticMarkup(<Automations api={makeApi({actor:'test',token:''})}
      flows={[]} owner={false} rows={[row]} error="" refresh={()=>{}} back={()=>{}} openRun={()=>{}} expanded="" expand={()=>{}}/>);
    assert.match(draw(sample),/class="ah-strip" role="img" aria-label="최근 3회 · /);
    assert.doesNotMatch(draw({...sample,recent:[]}),/class="ah-strip"/);
  }finally{
    if(previous)Object.defineProperty(globalThis,'localStorage',previous);else Reflect.deleteProperty(globalThis,'localStorage');
  }
  const style=readFileSync(new URL('./automations.css',import.meta.url),'utf8');
  assert.match(style,/@container automations \(max-width:700px\)\{[\s\S]*?\.ah-table \.ah-row>\.ah-strip\{grid-column:2\/-1;grid-row:4;height:12px\}/);
  assert.doesNotMatch(style,/\.ah-strip\{display:none/);
});

test('A 실행을 본 뒤 B에서 자동화를 열면 뒤로 갈 위치에 A 실행이 남지 않는다',()=>{
  const state={returnBoard:'A',run:'runA',other:7};
  assert.deepEqual(boardReturn(state,'B'),{returnBoard:'B',other:7});
  assert.deepEqual(boardReturn(null,'B'),{returnBoard:'B'});
});

test('실행 번호와 보드가 모두 맞는 응답만 받아들인다',()=>{
  const detail={run:{id:'runA',flow_id:'A'}} as RunDetail;
  assert.equal(boardRun(detail,'B','runA'),undefined);
  assert.equal(boardRun(detail,'A','runB'),undefined);
  assert.equal(boardRun(detail,'A','runA'),detail);
});

test('뒤로 가기가 보드를 바꿀 때는 보내지 않은 대화도 확인한다',()=>{
  const drafts=createDrafts(),leave=()=>!drafts.any();
  drafts.set('chat','아직 쓰는 중');
  assert.equal(canPopBoard('A','B',null,()=>true,leave),false);
  assert.equal(canPopBoard('A','A',null,()=>true,leave),true);
  assert.equal(canPopBoard('A',undefined,'',()=>true,leave),true);
  assert.equal(canPopBoard('A',undefined,'',()=>false,leave),false);
  drafts.set('chat','');
  assert.equal(canPopBoard('A','B',null,()=>true,leave),true);
});

test('자동화를 다시 열면 폴더 선택 요청과 별개로 쓰던 양식을 불러온다',()=>{
  const memory:FormMemory={current:{draft:{locale:'ko',flow:'board',kind:'folder',path:'/test/folder',source:'',repeat:'week',days:[2],at:'15:10',on:'',day:1,
    minute:'0',minutes:'15',inputs:{test:0},raw:'{"test":1}'}}};
  const draw=()=>renderToStaticMarkup(<Automations api={makeApi({actor:'test',token:''})} flows={[]} owner
    rows={[]} error="" refresh={()=>{}} back={()=>{}} openRun={()=>{}} expanded="" expand={()=>{}} memory={memory}/>);
  const restored=draw();
  assert.match(restored,/data-unsaved="true"/);
  assert.ok(restored.includes('/test/folder'));
  assert.ok(restored.includes('test&quot;:1'));
  // A board that is opened to be automated is not given what was written for another one.
  assert.equal(pickedUp(memory.current,{board:'board'}),memory.current);
  assert.deepEqual(pickedUp(memory.current,{board:'other'}),{board:'other'});
  memory.current=undefined;
  assert.doesNotMatch(draw(),/id="ah-form"/);
});

test('승인 의견이나 선택, 확인 근거를 적는 동안에는 다른 자동화 알림을 이 창에서 열지 않는다',()=>{
  const replies:boolean[]=[];
  assert.equal(unsavedReply(''),undefined);
  for(const dirty of [unsavedReply('승인 의견'),unsavedReply('',0),unsavedReply('확인 근거')]){
    const page={querySelector:(selector:string)=>dirty&&selector==='.ah-main [data-unsaved]'?{}:null} as Pick<Document,'querySelector'>;
    receiveAutomationOpen({data:{type:'anthill-open',url:'/?automation=b'},ports:[{postMessage:value=>replies.push(value),close:()=>{}}]},
      {inAutomation:true,unsaved:()=>unsavedAutomation(page),expand:()=>assert.fail('작성 중인 카드가 닫힘'),show:()=>false});
  }
  assert.deepEqual(replies,[false,false,false]);
});

test('가려진 보드에서 끝난 실행은 돌아온 뒤에도 결과 창을 띄우지 않는다',()=>{
  const watched={current:undefined},run=(status:string)=>({run:{id:'r',status}} as RunDetail);
  assert.equal(finishedInView(watched,run('running'),false),false);
  assert.equal(finishedInView(watched,run('completed'),true),false);
  assert.equal(finishedInView(watched,run('completed'),false),false);
  assert.equal(finishedInView(watched,run('waiting'),false),false);
  assert.equal(finishedInView(watched,run('completed'),false),true);
});

test('처음 화면 맞춤은 너비와 높이가 모두 생겨야 한 번 실행한다',t=>{
  const before=Object.getOwnPropertyDescriptor(globalThis,'ResizeObserver');
  let resize:(()=>void)|undefined,fits=0;
  Object.defineProperty(globalThis,'ResizeObserver',{configurable:true,value:class {
    constructor(fn:()=>void){resize=fn;}
    observe(){}
    disconnect(){resize=undefined;}
  }});
  t.after(()=>{if(before)Object.defineProperty(globalThis,'ResizeObserver',before);else Reflect.deleteProperty(globalThis,'ResizeObserver');});
  const frame={clientWidth:0,clientHeight:0};
  whenMeasured(frame as HTMLElement,()=>fits++);
  assert.equal(fits,0);
  frame.clientWidth=600;resize?.();assert.equal(fits,0);
  frame.clientHeight=400;resize?.();assert.equal(fits,1);
  resize?.();assert.equal(fits,1);
  whenMeasured(frame as HTMLElement,()=>fits++);
  assert.equal(fits,2);
});

test('편집 폼은 앱 언어와 저장한 결과물 언어를 구분한다',t=>{
  const before=getAppLocale();
  t.after(()=>setAppLocale(before));
  const draw=(edit?:AutomationView)=>renderToStaticMarkup(<AutomationForm start={{edit}} flows={[]}
    api={makeApi({actor:'test',token:''})} owner={false} close={()=>{}} saved={()=>{}} setSaving={()=>{}}/>);
  for(const locale of appLocales){
    setAppLocale(locale);
    const fresh=draw();
    assert.ok(fresh.includes(tr(locale,'결과물 언어')));
    assert.ok(fresh.includes('value="'+locale+'" selected="">'+languageNames[locale]));
    assert.match(fresh,/value="09:00"/);
    assert.match(draw(sample),/value="ko" selected="">한국어/);
    assert.match(draw({...sample,locale:'ja'}),/value="ja" selected="">日本語/);
  }
});

test('폴더를 고를 권한 안내는 앱 언어를 따르고 실행 언어는 그대로 둔다',t=>{
  const before=getAppLocale();
  t.after(()=>setAppLocale(before));
  const source='이 Anthill의 주인만 할 수 있습니다.';
  const edit:AutomationView={...sample,locale:'ja',trigger:{kind:'folder',path:'/fixture/inbox'}};
  const draw=(owner:boolean)=>renderToStaticMarkup(<AutomationForm start={{edit}} flows={[]}
    api={makeApi({actor:'test',token:''})} owner={owner} close={()=>{}} saved={()=>{}} setSaving={()=>{}}/>);
  for(const locale of appLocales){
    setAppLocale(locale);
    const guest=draw(false),owner=draw(true),notice=tr(locale,source);
    if(locale!=='ko')assert.notEqual(notice,source,locale);
    assert.ok(guest.includes(notice),locale);
    assert.ok(!guest.includes('/fixture/inbox')&&!guest.includes(tr(locale,'폴더 바꾸기')),locale);
    assert.ok(owner.includes('/fixture/inbox')&&owner.includes(tr(locale,'폴더 바꾸기')),locale);
    assert.ok(!owner.includes(notice),locale);
    for(const markup of [guest,owner])assert.match(markup,/value="ja" selected="">日本語/);
  }
});

test('단계 상태는 앱 언어를 따르고 저장한 원문과 치환자를 보존한다',t=>{
  const before=getAppLocale();
  t.after(()=>setAppLocale(before));
  const title='완료 {0}';
  for(const locale of appLocales){
    setAppLocale(locale);
    const row={...sample,title,noteText:{source:'‘{0}’ 결과 확인',values:[title]}};
    const markup=renderToStaticMarkup(<Automations api={makeApi({actor:'test',token:''})} flows={[]} owner={false}
      rows={[row]} error="" refresh={()=>{}} back={()=>{}} openRun={()=>{}} expanded="a" expand={()=>{}}/>);
    for(const word of [title,tr(locale,'자동화'),tr(locale,'승인 기다림'),tr(locale,'매일 {0}','07:00')])assert.ok(markup.includes(word),word);
    assert.equal(notice(row),tr(locale,'‘{0}’ 결과 확인',title));
    assert.ok(notice(row).includes(title));
    assert.equal(notice({...sample,note:'‘'+title+'’ 단계'}),tr(locale,'‘{0}’ 단계',title));
  }
});

test('결과물 언어만 저장하면 다른 기기에서 바꾼 예약과 입력을 유지한다', async () => {
  const {saveAutomationEdit} = await import('./AutomationForm.tsx');
  const previous = {...sample, inputs:{person:'처음'}};
  const fromOtherDevice:AutomationView = {...previous, inputs:{person:'다른 기기의 변경'}, trigger:{
    kind:'time', schedule:{every:'week', days:ALL_DAYS, at:'11:45'},
  }};
  let stored = fromOtherDevice;
  const api = {
    async changeAutomation(id:string, body:object) {
      assert.equal(id,previous.id);
      assert.deepEqual(body,{locale:'ja',previous:{locale:'ko'}});
      stored = {...stored,locale:'ja'};
      return {automation:stored};
    },
    async getAutomation() { return {automation:stored,past:[],gates:[]}; },
  };
  const result = await saveAutomationEdit(api,previous,{locale:'ja',trigger:previous.trigger,inputs:previous.inputs});
  assert.equal(result.automation.locale,'ja');
  assert.deepEqual(result.automation.trigger,fromOtherDevice.trigger);
  assert.deepEqual(result.automation.inputs,fromOtherDevice.inputs);
});

test('저장할 때 변경한 필드만 보낸다. 이전 값은 같은 필드에서 가져온다', async t => {
  const {saveAutomationEdit} = await import('./AutomationForm.tsx');
  const original = {...sample,inputs:{name:'보존',nested:{a:1,b:[2,3]}}};
  const trigger = {kind:'folder',path:'/fixture/new'} as const;
  const inputs = {name:'보존',nested:{a:1,b:[3,2]}};
  const calls:unknown[]=[];
  t.mock.method(globalThis,'fetch',async (path:string,init:RequestInit)=>{
    calls.push([path,init.method,JSON.parse(String(init.body))]);
    return Response.json({error:'그사이 이 자동화가 바뀌었습니다. 지금 상태를 확인하고 다시 해 주세요.'},{status:409});
  });
  await assert.rejects(saveAutomationEdit(makeApi({actor:'test',token:''}),original,{trigger,inputs,locale:'ko'}),{status:409});
  assert.deepEqual(calls,[['/api/automations/a','POST',{
    trigger,inputs,previous:{trigger:original.trigger,inputs:original.inputs},
  }]]);
  assert.deepEqual(original.inputs.nested.b,[2,3]);
});

test('입력 키 순서만 다른 값은 저장하지 않고 현재 행을 반환한다', async () => {
  const {saveAutomationEdit} = await import('./AutomationForm.tsx');
  const edit = {...sample,inputs:{top:{x:'원문',y:[{a:true,b:null}]}},locale:'ja' as const};
  const current = {...edit,inputs:{top:'다른 기기의 현재 값'},locale:'fr' as const};
  const api = {
    async changeAutomation() { return assert.fail('변경 없는 폼에서 쓰기 요청을 보냈습니다.'); },
    async getAutomation(id:string) { assert.equal(id,edit.id); return {automation:current,past:[],gates:[]}; },
  };
  const {automation}=await saveAutomationEdit(api,edit,{
    trigger:edit.trigger,inputs:{top:{y:[{b:null,a:true}],x:'원문'}},locale:'ja',
  });
  assert.equal(automation,current);
});

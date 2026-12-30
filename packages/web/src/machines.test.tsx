/** @jsxRuntime automatic */
/// <reference types="node" />
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderToStaticMarkup} from 'react-dom/server';
import {appLocales,SERVER,tr,type Flow,type MachineView} from '@aflow/core';
import machineMessages from '../../core/src/locales/machines-ui.ts';
import {ApiError,makeApi,type Api,type ProjectCandidate} from './api.ts';
import {Command} from './ConnectionCheck.tsx';
import {getAppLocale,setAppLocale} from './i18n.ts';
import {projectCandidates} from './ProjectPicker.tsx';
import {BoardRow,Projects,type Project} from './Projects.tsx';
import {MachineSelect} from './machines.tsx';
import {MachineMap,MachineNotes} from './MachineSettings.tsx';
import {answerHeld,boardMachine,canChooseMachine,machineError,machineName,runPlaceText,runState} from './machineText.ts';
import {placeOf} from './places.ts';
import type {ShelfView} from './shelf.ts';

const server:MachineView={id:SERVER,server:true,name:'서버',online:true,boards:1};
const mac:MachineView={id:'other/mac',name:'작업실',online:false,boards:2,seen_at:'2026-12-25T10:00:00Z'};

test('실행 위치 선택과 설정 안내는 다른 Mac을 추가한 주인에게만 보인다',()=>{
  const connected={machines:[server,mac],boards:{}};
  assert.equal(canChooseMachine(true),false);
  assert.equal(canChooseMachine(true,{machines:[server],boards:{}}),false);
  assert.equal(canChooseMachine(false,connected),false);
  assert.equal(canChooseMachine(undefined,connected),false);
  assert.equal(canChooseMachine(true,connected),true);
});

test('Mac 목록만 없는 옛 서버는 조용히 처리하고 실행 위치 충돌 이유는 보존한다',async t=>{
  const reason='보드에 연결된 폴더가 다른 Mac에 있습니다.';
  const fetch=t.mock.method(globalThis,'fetch',async(path:string)=>path.endsWith('/place')?
    Response.json({error:reason},{status:409}):new Response('<p>옛 서버</p>',{status:404}));
  const api=makeApi({actor:'test',token:'',desktop:true});
  assert.deepEqual(await api.machines(),{machines:[],boards:{}});
  await assert.rejects(api.setPlace('board',mac.id),(err:unknown)=>err instanceof ApiError&&err.status===409&&err.message===reason);
  await assert.rejects(api.catalog(mac.id),(err:unknown)=>err instanceof ApiError&&err.status===404);
  fetch.mock.mockImplementation(async()=>Response.json({error:'서버 오류'},{status:500}));
  await assert.rejects(api.machines(),/서버 오류/);
});

test('Mac 관리와 프로젝트 연결은 로그인한 주인과 지정된 Mac을 보낸다',async t=>{
  const calls:unknown[]=[];
  t.mock.method(globalThis,'fetch',async(path:string,init:RequestInit)=>{
    const headers=new Headers(init.headers);
    calls.push([init.method,path,init.body&&JSON.parse(String(init.body)),headers.get('x-human-token')]);
    return Response.json({});
  });
  const api=makeApi({actor:'test',token:'session-fixture'});
  await api.renameMachine(mac.id,'편집실');
  await api.removeMachine(mac.id);
  await api.setPlace('board/a',SERVER);
  await api.chooseFolder(mac.id);
  await api.catalog(mac.id);
  await api.connectProject('/mock/work','작업',undefined,mac.id);
  await api.assignProject('board/a','/mock/work',true,mac.id);
  await api.chooseFolder(SERVER);
  assert.deepEqual(calls,[
    ['POST','/api/machines/other%2Fmac',{name:'편집실'},'session-fixture'],
    ['DELETE','/api/machines/other%2Fmac',undefined,'session-fixture'],
    ['POST','/api/flows/board%2Fa/place',{machine:SERVER},'session-fixture'],
    ['POST','/api/projects/folder',{machine:mac.id},'session-fixture'],
    ['GET','/api/projects/catalog?machine=other%2Fmac',undefined,'session-fixture'],
    ['POST','/api/projects/connect',{path:'/mock/work',name:'작업',machine:mac.id},'session-fixture'],
    ['POST','/api/projects',{flow_id:'board/a',path:'/mock/work',primary:true,machine:mac.id},'session-fixture'],
    ['POST','/api/projects/folder',{},'session-fixture'],
  ]);
});

test('모델과 스킬 목록은 Mac마다 따로 캐시한다',async t=>{
  const calls:string[]=[];
  t.mock.method(globalThis,'fetch',async(path:string)=>{calls.push(path);return Response.json({path});});
  const api=makeApi({actor:'test',token:''});
  for(const list of [api.models,api.skills]){
    const local=list(),remote=list(mac.id);
    assert.notEqual(local,remote);
    assert.equal(list(SERVER),local);
    assert.equal(list(mac.id),remote);
    await Promise.all([local,remote,list('third')]);
  }
  assert.deepEqual(calls,['/api/models','/api/models?machine=other%2Fmac','/api/models?machine=third',
    '/api/skills','/api/skills?machine=other%2Fmac','/api/skills?machine=third']);
});

test('추가한 Mac이 있을 때만 실행 위치를 표시하며 이름과 상태를 함께 읽을 수 있다',()=>{
  const draw=(machines:MachineView[])=>renderToStaticMarkup(<MachineSelect machines={machines} label="실행할 곳" value={mac.id} disabled change={()=>{}}/>);
  assert.equal(draw([]),'');
  assert.equal(draw([server]),'');
  assert.match(draw([server,mac]),/실행할 곳<select disabled="">.*서버 · 켜짐.*작업실 · 꺼짐/);
  assert.equal(boardMachine({machines:[server,mac],boards:{work:mac.id}},'work'),mac.id);
  assert.equal(boardMachine({machines:[server,mac],boards:{work:mac.id}},'home'),SERVER);
});

test('Mac 그림은 연결된 목록 그대로이고, 켜진 Mac으로만 보드가 오간다',()=>{
  const draw=(set:Partial<MachineView>,props:Partial<Parameters<typeof MachineMap>[0]>={})=>{
    const reply={machines:[server,{...mac,...set}],boards:{},here:SERVER};
    return renderToStaticMarkup(<MachineMap keeper={placeOf(reply,SERVER)!} places={[placeOf(reply,mac.id)!]} {...props}/>);
  }
  const off=draw({}),on=draw({online:true});
  assert.match(off,/이 Mac.*보드 3개를 모두 보관.*1개는 여기서 실행.*꺼짐.*작업실.*2개 실행/s);
  assert.match(off,/data-line="off"/);
  assert.doesNotMatch(off,/map-courier/);
  assert.match(on,/data-line="on".*map-courier.*켜짐/s);
  // Only the owner gets something to press.
  assert.doesNotMatch(on,/<button/);
  assert.match(draw({},{add(){},change(){}}),/작업실 정리.*Mac 추가/s);
  assert.match(draw({},{add(){},waiting:true}),/data-line="waiting".*기다리는 중/s);
});

test('꺼졌거나 문제가 있는 Mac만 그 까닭을 글로 알린다',()=>{
  const note=(set:Partial<MachineView>)=>renderToStaticMarkup(<MachineNotes places={[placeOf({machines:[server,{...mac,...set}],boards:{}},mac.id)!]}/>);
  assert.match(note({}),/작업실<\/b> 꺼져 있습니다. 마지막 연결은/);
  assert.match(note({seen_at:undefined}),/아직 연결한 기록이 없습니다/);
  assert.match(note({online:true,problem:'키가 맞지 않습니다.'}),/키가 맞지 않습니다/);
  assert.equal(note({online:true}),'');
});

test('영어에서 서버와 Server는 실행 위치와 기기 그림에서 구분된다',t=>{
  const initial=getAppLocale();
  t.after(()=>setAppLocale(initial));
  setAppLocale('en');
  const remote={...mac,name:'Server',online:true};
  const reply={machines:[server,remote],boards:{}};
  const picker=renderToStaticMarkup(<MachineSelect machines={reply.machines} label="실행할 곳" value={remote.id} change={()=>{}}/>);
  assert.match(picker,/value="server">서버 · Online<\/option>.*value="other\/mac" selected="">Server · Online<\/option>/);
  const keeper=placeOf(reply,SERVER)!;
  assert.equal(keeper.name,'서버');
  const map=renderToStaticMarkup(<MachineMap keeper={keeper} places={[placeOf(reply,remote.id)!]}/>);
  assert.match(map,/<b title="서버">서버<\/b>.*<b title="Server">Server<\/b>/);
});

test('기기 연결 오류는 같은 응답에서 새 언어를 따르고 외부 진단은 그대로 남는다',t=>{
  const initial=getAppLocale();
  t.after(()=>setAppLocale(initial));
  const source='이 Mac의 Anthill이 오래됐습니다. 이 Mac에서 업데이트해 주세요.';
  const english='This Mac runs an older version of Anthill. Update Anthill on this Mac.';
  const diagnostic='연결 중';
  const stored:MachineView={...mac,problem:english,problemSource:source};
  const legacy={...mac,id:'legacy',name:'Legacy',problem:diagnostic};
  const reply={machines:[server,stored,legacy],boards:{}};
  const places=[placeOf(reply,mac.id)!,placeOf(reply,legacy.id)!];
  const draw=()=>renderToStaticMarkup(<MachineNotes places={places}/>);
  setAppLocale('en');
  assert.ok(draw().includes(english));
  setAppLocale('fr');
  assert.ok(draw().includes('Ce Mac utilise une ancienne version d’Anthill. Mettez Anthill à jour sur ce Mac.'));
  assert.ok(!draw().includes(english));
  assert.match(draw(),/<span class="field-error"> 연결 중<\/span>/);
});

const board={id:'b1',title:'예시 보드',updated_at:'2026-12-25T10:00:00Z'} as Flow;

test('보드 줄은 다른 곳에서 돌 때 이름을, 컴퓨터가 하나일 때는 전과 같은 표시를 보인다',()=>{
  const row=(props:Partial<Parameters<typeof BoardRow>[0]>)=>renderToStaticMarkup(<BoardRow flow={board} current={false} pick={()=>{}} {...props}/>);
  const place=placeOf({machines:[server,mac],boards:{}},mac.id)!;
  assert.doesNotMatch(row({}),/에서 실행/);
  assert.match(row({place,named:true}),/title="예시 보드\n작업실에서 실행 · 꺼짐 \(데스크톱\)".*board-place">작업실에서 실행 · 꺼짐/s);
  // Without the words the shape carries them for a screen reader.
  assert.match(row({place}),/role="img" aria-label="작업실에서 실행 · 꺼짐 \(데스크톱\)"/);
});

test('Mac 폴더 연결은 주인에게만 보인다',()=>{
  const history={show(){},update(){},ready:()=>true,open(){}};
  const list=(human:boolean)=>renderToStaticMarkup(<Projects flows={[board]} active={null} pick={()=>{}} api={{} as Api} human={human} history={history} shelf={{edit:async()=>{}} as unknown as ShelfView} add={()=>{}}/>);
  assert.match(list(true),/Mac 폴더 연결/);
  assert.doesNotMatch(list(false),/Mac 폴더 연결/);
});

test('원격 실행은 대기와 연결 끊김, 보류 중인 멈춤을 이름에 맞는 조사로 표시한다',()=>{
  const place={machine:mac.id,name:'작업실',online:false};
  assert.deepEqual(runPlaceText({...place,waiting:true}),[
    '작업실에서 시작하기를 기다립니다.',
    '작업실과 연결이 끊겼습니다. 마지막으로 받은 상태입니다.',
  ]);
  assert.deepEqual(runPlaceText({...place,name:'본사',stopping:true}),[
    '본사가 켜지면 멈춥니다.',
    '본사와 연결이 끊겼습니다. 마지막으로 받은 상태입니다.',
  ]);
  assert.equal(runPlaceText({...place,name:'공장 Mac',stopping:true})[0],'공장 Mac이 켜지면 멈춥니다.');
  assert.deepEqual(runPlaceText({...place,online:true}),[]);
  // Nobody but that Mac can take an answer, so the buttons say when it can.
  assert.equal(answerHeld({...place,name:'공장 Mac'}),'공장 Mac이 켜지면 답할 수 있습니다.');
  assert.match(answerHeld({...place,online:true,stopping:true})!,/멈추는 중/);
  assert.equal(answerHeld({...place,online:true}),undefined);
  assert.equal(answerHeld(),undefined);
  assert.equal(runState('waiting',{...place,stopping:true}),'멈추는 중');
  assert.equal(runState('running',{...place,waiting:true}),'시작 대기');
  assert.equal(runState('running',place),runState('running'));
  assert.equal(runState('cancelled',{...place,stopping:true}),runState('cancelled'));
  assert.deepEqual(runPlaceText(),[]);
});

test('프로젝트 후보와 연결 표시는 선택한 Mac에만 속한다',()=>{
  const common='/Users/Shared/design';
  const projects:Project[]=[
    {name:'서버 프로젝트',path:common,activity:[],links:[],recap:[]},
    {name:'작업실 전용',path:'/Users/Shared/remote',machine:mac,activity:[],links:[],recap:[]},
  ];
  const candidate=(path:string,name:string):ProjectCandidate=>({path,name,sources:['codex'],recent:0,worktree:false});
  const local={machine:SERVER,rows:[candidate(common,'서버 목록'),candidate('/local-only','이전 목록')]};
  const remote={machine:mac.id,rows:[candidate(common,'같은 경로의 다른 폴더')]};
  const stale=projectCandidates(projects,mac.id,local);
  assert.deepEqual(stale.candidates.map(row=>row.name),['작업실 전용']);
  assert.deepEqual([...stale.linked],['/Users/Shared/remote']);
  const current=projectCandidates(projects,mac.id,remote);
  assert.deepEqual(current.candidates.map(row=>row.name),['같은 경로의 다른 폴더','작업실 전용']);
  assert.equal(current.linked.has(common),false);
  const back=projectCandidates(projects,SERVER,local);
  assert.deepEqual(back.candidates.map(row=>row.name),['서버 목록','이전 목록']);
  assert.equal(back.linked.has(common),true);
});

test('Mac 번역팩은 여섯 번역에 치환자와 문구를 모두 제공한다',()=>{
  const tokens=(s:string)=>[...new Set(s.match(/\{\d+\}/g)??[])].sort();
  for(const [key,values] of Object.entries(machineMessages)){
    assert.equal(values.length,appLocales.length-1,key);
    for(const value of values){
      assert.ok(value.trim(),key);
      assert.doesNotMatch(value,/[가-힣]/,key);
      assert.deepEqual(tokens(value),tokens(key),key);
    }
  }
});

test('Mac 상태를 번역하면서 사용자 이름, 옵션 코드와 복사 명령은 보존한다',()=>{
  const initial=getAppLocale();
  const userMac={...mac,name:'서버'};
  const userServer={...server,name:'작업실 {0}'};
  const command='AFLOW_EDITOR_TOKEN=편집자_키 fixture-command';
  try{
    for(const [index,locale] of appLocales.entries()){
      setAppLocale(locale);
      const expected=(key:keyof typeof machineMessages)=>locale==='ko'?key:machineMessages[key][index-1];
      assert.equal(machineName(server),server.name);
      assert.equal(machineName(userMac),userMac.name);
      assert.equal(machineName(userServer),expected('{0} (서버)').replace('{0}',userServer.name));
      const selection=renderToStaticMarkup(<MachineSelect machines={[server,userMac]} label="실행할 곳"
        value={userMac.id} change={()=>{}}/>);
      assert.ok(selection.includes(expected('실행할 곳')),locale);
      assert.ok(selection.includes('value="other/mac" selected="">서버 · '+expected('꺼짐')),locale);
      const label=expected('연결 명령');
      const markup=renderToStaticMarkup(<Command text={command} label={label}/>);
      assert.ok(markup.includes('<code>'+command+'</code>'),locale);
      assert.ok(markup.includes('aria-label="'+tr(locale,'{0} 복사',label)+'"'),locale);
      assert.ok(runPlaceText({machine:mac.id,name:userServer.name,online:false,waiting:true})[0].includes(userServer.name),locale);
    }
    setAppLocale('en');
    assert.equal(machineError('‘작업실 {1}’에 연결되어 있지 않습니다. 그 Mac이 켜져 있고 인터넷에 연결되어 있는지 확인해 주세요.'),
      '“작업실 {1}” isn’t connected. Check that the Mac is on and connected to the internet.');
    assert.equal(machineError('‘작업실’에서 답이 오지 않습니다. 잠시 뒤에 지금 상태를 확인해 주세요.'),
      '“작업실” isn’t responding. Check its status again in a moment.');
    assert.equal(machineError('fixture 원문 /some/path'), 'fixture 원문 /some/path');
  }finally{setAppLocale(initial);}
});

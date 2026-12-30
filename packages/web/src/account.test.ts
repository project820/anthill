import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Account} from './Account.tsx';
import {getAppLocale,setAppLocale,ui} from './i18n.ts';
import {clearSession,googleReturn,keepSession,makeApi,readIdentity,rememberGoogle,SESSION_KEY} from './api.ts';

function browser(t:TestContext,pathname='/'){
  const local=new Map<string,string>(),tab=new Map<string,string>();
  const storage=(data:Map<string,string>)=>({
    getItem:(key:string)=>data.get(key)??null,
    setItem:(key:string,value:string)=>data.set(key,value),
    removeItem:(key:string)=>data.delete(key),
  });
  const location=new URL(pathname,'http://localhost:5301');
  const history={state:{fromBoard:true},replaceState(state:unknown,_title:string,url:string|URL){
    assert.deepEqual(state,history.state);
    location.href=new URL(url,location).href;
  }};
  for(const [key,value] of Object.entries({window:{location,history},localStorage:storage(local),sessionStorage:storage(tab)})){
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else Reflect.deleteProperty(globalThis,key);});
  }
  return {local,tab,location};
}

test('계정 세션은 다른 탭에서도 읽고 만료 응답은 새 세션을 지우지 않는다',t=>{
  const {local,tab}=browser(t);
  assert.equal(readIdentity().token,'');
  keepSession('s_first');
  const first=readIdentity();
  assert.equal(first.token,'s_first');
  assert.equal(local.get(SESSION_KEY),first.token);
  assert.equal(tab.size,0);
  keepSession('s_second');
  clearSession(first);
  assert.equal(readIdentity().token,'s_second');
  clearSession(readIdentity());
  assert.equal(readIdentity().token,'');
});

test('주소와 저장소에서 예전 키를 지운 뒤 탭의 초대 키만 받는다',t=>{
  const {local,tab,location}=browser(t,'/?k=retired&board=f&automation=a');
  local.set(SESSION_KEY,'s_here');
  tab.set('anthill.key','retired');
  assert.equal(readIdentity().token,'s_here');
  assert.equal(tab.has('anthill.key'),false);
  assert.equal(location.search,'?board=f&automation=a');
  keepSession('edit_invited',true);
  const invited=readIdentity();
  assert.equal(invited.editor,true);
  assert.equal(invited.token,'edit_invited');
  assert.equal(tab.get('anthill.key'),'edit_invited');
  assert.equal(local.get(SESSION_KEY),'s_here');
  clearSession(invited);
  assert.equal(readIdentity().token,'s_here');
});

test('Google에서 돌아오면 주소를 먼저 비우고 원래 보드와 자동화를 유지한다',async t=>{
  const {location}=browser(t,'/?board=f-1&automation=');
  rememberGoogle('state_1');
  location.pathname='/signin/google';
  location.search='?code=synthetic&state=state_1';
  const reply=googleReturn();
  assert.deepEqual(reply,{code:'synthetic',state:'state_1'});
  assert.equal(location.pathname,'/');
  assert.equal(location.search,'?board=f-1&automation=');
  assert.equal(googleReturn(),undefined);
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    assert.equal(location.searchParams.has('code'),false);
    assert.equal(url,'/api/session/google/finish');
    assert.equal(init.body,JSON.stringify(reply));
    return Response.json({token:'s_new',account:{name:'가상 사용자',owner:true}});
  });
  const api=makeApi(readIdentity());
  assert.equal((await api.finishGoogle('synthetic','state_1')).account.owner,true);
});

test('Google 응답의 state가 다르면 거절하고 다음 응답에도 재사용하지 않는다',t=>{
  const {tab,location}=browser(t,'/?board=f');
  rememberGoogle('expected');
  location.href=new URL('/signin/google?code=synthetic&state=wrong',location).href;
  assert.match((googleReturn() as {error:string;}).error,/로그인 요청을 확인하지 못했습니다/);
  assert.equal(location.search,'?board=f');
  assert.equal(tab.size,0);
  location.href=new URL('/signin/google?code=synthetic&state=expected',location).href;
  assert.match((googleReturn() as {error:string;}).error,/로그인 요청을 확인하지 못했습니다/);
  assert.equal(location.search,'');
});

test('Google에서 취소하면 짧은 안내를 보이고 주소에서 상태를 지운다',t=>{
  const {location}=browser(t);
  rememberGoogle('expected');
  location.href=new URL('/signin/google?error=access_denied&state=expected',location).href;
  assert.deepEqual(googleReturn(),{error:'Google 로그인이 취소됐습니다.'});
  assert.equal(location.pathname+location.search,'/');
});

test('Google 취소 안내는 돌아온 뒤 선택한 언어로도 표시한다',t=>{
  const {location}=browser(t);
  const initial=getAppLocale();
  t.after(()=>setAppLocale(initial));
  setAppLocale('fr');
  rememberGoogle('expected');
  location.href=new URL('/signin/google?error=access_denied&state=expected',location).href;
  const result=googleReturn();
  assert.ok(result&&'error' in result);
  assert.equal(ui(result.error),'La connexion avec Google a été annulée.');
  setAppLocale('ja');
  assert.equal(ui(result.error),'Google ログインがキャンセルされました。');
});

test('로그인과 공유는 세션 머리글을 쓰고 공유를 끝내도 세션은 남는다',async t=>{
  const {local}=browser(t);
  const calls:unknown[]=[];
  const account={name:'테스트',owner:true};
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    const headers=new Headers(init.headers);
    calls.push([init.method,url,headers.get('x-human-token'),headers.get('x-anthill-desktop'),init.body]);
    if(url==='/api/session'&&init.method==='POST')return Response.json({token:'s_person',account});
    return Response.json({ok:true});
  });
  const signed=await makeApi(readIdentity()).signIn();
  keepSession(signed.token);
  const api=makeApi(readIdentity());
  await api.session();
  await api.startGoogle();
  await api.startSharing('f');
  await api.endSharing();
  assert.equal(local.get(SESSION_KEY),'s_person');
  await api.signOut();
  assert.deepEqual(calls,[
    ['POST','/api/session',null,'1','{}'],['GET','/api/session','s_person','1',undefined],
    ['POST','/api/session/google','s_person','1','{}'],['POST','/api/flows/f/room','s_person','1','{}'],
    ['DELETE','/api/sharing','s_person','1',undefined],['DELETE','/api/session','s_person','1',undefined],
  ]);
});

test('401은 JSON, 이미지, 첨부, PDF 요청에서 알리고 연결 실패는 세션 만료로 알리지 않는다',async t=>{
  let alerts=0;
  const api=makeApi({actor:'시험',token:'s_token',desktop:true},()=>alerts++);
  const f={id:'f',name:'f.txt'};
  t.mock.method(globalThis,'fetch',async ()=>Response.json({error:'로그인이 필요합니다.'},{status:401}));
  for(const call of [()=>api.listFlows(),()=>api.picture('run','photo.png'),()=>api.file('f',f),()=>api.sendFile('f',new File(['a'],'f.txt')),()=>api.pdf('<p>글</p>')])
    await assert.rejects(call,{status:401});
  assert.equal(alerts,5);
  t.mock.method(globalThis,'fetch',async ()=>{throw new Error('offline');});
  await assert.rejects(api.session(),/서버에 연결할 수 없습니다/);
  assert.equal(alerts,5);
});

test('로그인에 실패하면 서버가 알려 준 이유를 읽을 수 있다',async t=>{
  t.mock.method(globalThis,'fetch',async ()=>Response.json({error:'허용된 계정이 아닙니다.'},{status:403}));
  await assert.rejects(makeApi({actor:'시험',token:'',desktop:true}).finishGoogle('code','state'),
    {status:403,message:'허용된 계정이 아닙니다.'});
});

test('계정 단추는 이름 첫 글자, 연결 상태와 로그아웃을 표시한다',()=>{
  const html=renderToStaticMarkup(createElement(Account,{
    account:{name:'봄 사용자',email:'example@example.test',owner:false},name:'나',connection:'online',signOut(){},
  }));
  assert.match(html,/data-connection="online"[^>]+>봄<\/button>/);
  assert.match(html,/봄 사용자.*example@example.test.*로그아웃/);
});


test('계정 팝오버는 선택한 언어로 읽고 이름과 주소는 유지한다',t=>{
  const previous=getAppLocale();
  t.after(()=>setAppLocale(previous));
  setAppLocale('fr');
  const html=renderToStaticMarkup(createElement(Account,{
    account:{name:'봄 {0}',email:'example@example.test',owner:true},name:'나',signOut(){},
  }));
  const panel=html.match(/popoverTarget="([^"]+)"|popovertarget="([^"]+)"/)?.slice(1).find(Boolean);
  assert.ok(panel && html.includes('id="'+panel+'" popover="auto"'));
  assert.match(html,/aria-label="Compte de 봄 \{0\}"/);
  assert.match(html,/aria-label="Compte".*example@example\.test.*Se déconnecter/);
});

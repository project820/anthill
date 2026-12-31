/** @jsxRuntime automatic */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {renderToStaticMarkup as render} from 'react-dom/server';
import {appLocales,tr,type Flow,type TalkView} from '@aflow/core';
import {makeApi} from './api.ts';
import {getAppLocale,setAppLocale} from './i18n.ts';
import {RoomPanel} from './Collaboration.tsx';
import {BoardSearch} from './BoardSearch.tsx';
import {SketchList,DeleteSketches,SketchBar,KeepNotice,Followers,company,OfferSetting,splitSketches,lastPage,neighbor,noticeTime,samePages} from './Sketchbook.tsx';
import messages from '../../core/src/locales/sketchbook.ts';

const at='2026-12-27T02:34:56Z';
const page=(flow_id:string)=>({flow_id,title:'Drawing '+flow_id,summary:'A < B',at});
const book:TalkView={id:'codex:abc',program:'codex',title:'Drawing a',opened_at:at,folded:false,pages:['a','b','c'].map(page)};
const past:TalkView={...book,id:'grok:def',program:'grok',title:'Drawing d',folded:true,pages:[page('d')]};
const flows:Flow[]=['d','x','c','b','a','y'].map(id=>({id,title:'Drawing '+id,layout:'LR',rev:1,created_at:at,updated_at:at}));
const noop=()=>{};
const api=makeApi({actor:'test',token:''});
const sketch={book,index:1,projects:[{id:'one',name:'First project'}],turn:noop,changed:noop};

test('only regular boards reach lists and pickers, all boards remain searchable',()=>{
  const {boards,books,current}=splitSketches(flows,[book,past],'b');
  assert.deepEqual(boards.map(f=>f.id),['x','y']);
  assert.equal(flows.length,6);
  assert.deepEqual(books,[book,past]);
  assert.deepEqual(current,{book,index:1});
  assert.equal(splitSketches(flows,[book],'x').current,undefined);
  assert.equal(splitSketches(flows,undefined,'a').boards,flows);
  assert.equal(render(<SketchList books={[]} active={null} pick={noop}/>),'');
});

test('one row per conversation opens the last drawing, with past conversations closed',()=>{
  const html=render(<SketchList books={[book,past]} active="a" pick={noop}/>);
  assert.equal(html.match(/<button/g)?.length,2);
  assert.match(html,/aria-current="page"/);
  assert.match(html,/지난 대화 그림 1권/);
  assert.doesNotMatch(html,/<details[^>]* open|Drawing b|Drawing c/);
  assert.match(html,/>3<\/small>/);
  assert.equal(lastPage(book),'c');
});

test('turning stops at both ends and a single page needs no arrows',()=>{
  assert.equal(neighbor(book,1,-1),'a');
  assert.equal(neighbor(book,1,1),'c');
  assert.equal(neighbor(book,0,-1),undefined);
  assert.equal(neighbor(book,2,1),undefined);
  const draw=(b:TalkView,index:number)=>render(<SketchBar sketch={{...sketch,book:b,index}} api={api} error={noop}/>);
  const middle=draw(book,1);
  assert.match(middle,/2 \/ 3/);
  assert.match(middle,/title="A &lt; B"/);
  assert.match(middle,/이전 장/);
  assert.match(middle,/다음 장/);
  assert.ok(middle.indexOf('프로젝트 없이 보관')<middle.indexOf('First project'));
  assert.match(middle,/이 대화 그림 모두 지우기/);
  assert.doesNotMatch(draw(past,0),/이전 장|다음 장/);
  assert.match(render(<KeepNotice sketch={sketch} api={api} error={noop}/>),/보관하면 쓸 수 있습니다/);
});

test('recent search excludes sketches and sharing is replaced without changing regular boards',()=>{
  const {boards}=splitSketches(flows,[book,past],null);
  const recent=render(<BoardSearch api={api} flows={flows} recent={boards} active={null} open={noop} close={noop}/>);
  assert.match(recent,/Drawing x/);
  assert.doesNotMatch(recent,/Drawing [abcd]/);
  const room={enabled:false,owner:true,local:true,self:{id:'owner',name:'owner'},members:[]};
  const draw=(temporary:boolean)=>render(<RoomPanel api={api} room={room} flowId="a" messages={[]} refresh={noop} more={false}
    older={async()=>{}} ask={async()=>{}} insteadOfSharing={temporary?<KeepNotice sketch={sketch} api={api} error={noop}/>:undefined}/>);
  assert.match(draw(false),/공유 켜기/);
  assert.doesNotMatch(draw(true),/공유 켜기/);
  assert.match(draw(true),/보관하면 쓸 수 있습니다/);
});

test('the deletion count must still describe the same temporary pages',()=>{
  const dialog=render(<DeleteSketches book={book} close={noop} remove={async()=>{}}/>);
  assert.match(dialog,/그림 3장을 지울까요/);
  assert.match(dialog,/보관한 보드는 남습니다/);
  assert.match(dialog,/<button[^>]*autoFocus[^>]*>취소/i);
  assert.ok(samePages(book,{...book,title:'Edited'}));
  assert.ok(!samePages(book,{...book,pages:[...book.pages,page('z')]}));
  assert.ok(!samePages(book,{...book,pages:[page('z'),...book.pages.slice(1)]}));
  assert.ok(!samePages(book,undefined));
});

test('the follower notice expires exactly one minute after the report',()=>{
  const now=Date.parse(at);
  assert.equal(noticeTime(at,now),60000);
  assert.equal(noticeTime(at,now+59999),1);
  assert.equal(noticeTime(at,now+60000),0);
  assert.equal(noticeTime('invalid',now),0);
  assert.equal(noticeTime(undefined,now),0);
  const draw=(told_at?:string)=>render(<Followers flow="b" followers={[{talk:'claude:private',program:'claude',told_at}]} api={api} error={noop}/>);
  assert.doesNotMatch(draw(),/방금 알렸습니다|private/);
  assert.match(draw(new Date().toISOString()),/방금 알렸습니다/);
  assert.match(draw(),/그만 보기/);
  assert.equal(render(<Followers followers={[]} flow="a" api={api} error={noop}/>),'');
});

test('a conversation that follows is shown once, also when its tools have a line open',()=>{
  const people=[{actor:'Claude#aaaaaaaa',observer:true},{actor:'claude#cccc'}],followers=[{talk:'claude:one',program:'claude' as const},{talk:'codex:two',program:'codex' as const}];
  const {rows,rest}=company(people,followers);
  assert.deepEqual(rows.map(({talk,line})=>[talk,line?.actor]),[['claude:one','Claude#aaaaaaaa'],['codex:two',undefined]]);
  assert.deepEqual(rest.map(p=>p.actor),['claude#cccc']);
  // Two lines and one that follows: nobody can say whose is whose.
  const more=company([...people,{actor:'Claude#bbbbbbbb',observer:true}],followers);
  assert.deepEqual([more.rows[0].line,more.rest.length],[undefined,3]);
  // As many lines as follow: all of them follow, but what a line points at is said of nobody.
  const pair=company([{actor:'claude#a',observer:true},{actor:'claude#b',observer:true}],[followers[0],{talk:'claude:three',program:'claude'}]);
  assert.deepEqual([pair.rows.map(row=>row.line),pair.rest],[[undefined,undefined],[]]);
});

test('every locale has the same placeholders and a named read-only switch for non-owners',async()=>{
  const initial=getAppLocale();
  try{
    for(const locale of appLocales){
      await setAppLocale(locale);
      for(const key of Object.keys(messages)){
        const text=tr(locale,key);
        if(locale!=='ko')assert.doesNotMatch(text,/[가-힣]/);
        assert.deepEqual(text.match(/\{\d+\}/g),key.match(/\{\d+\}/g));
      }
      const features=render(<><SketchList books={[book,past]} active="a" pick={noop}/>
        <SketchBar sketch={sketch} api={api} error={noop}/><Followers followers={[{talk:book.id,program:book.program}]} flow="a" api={api} error={noop}/></>);
      if(locale!=='ko')assert.doesNotMatch(features,/[가-힣]/);
      assert.ok(features.includes(tr(locale,'프로젝트 없이 보관')));
      const html=render(<OfferSetting api={api} owner={false}/>);
      assert.match(html,/role="switch"/);
      assert.match(html,/disabled/);
      assert.ok(html.includes(tr(locale,'대화가 먼저 그림을 권하기')));
    }
  }finally{await setAppLocale(initial);}
});

test('sketch actions encode identifiers once and send the agreed request bodies',async t=>{
  const calls:unknown[]=[];
  t.mock.method(globalThis,'fetch',async(path:string,init:RequestInit)=>{
    calls.push([path,init.method,init.body]);
    return Response.json({ok:true});
  });
  await api.keepSketch('a');
  await api.keepSketch('b','project');
  await api.deleteTalk(book.id,['a','b']);
  await api.stopFollower('a',book.id);
  await api.offers();
  await api.setOffers(false);
  assert.deepEqual(calls,[
    ['/api/sketches/a/keep','POST','{}'],['/api/sketches/b/keep','POST','{"project_id":"project"}'],
    ['/api/talks/codex%3Aabc?pages=a,b','DELETE',undefined],['/api/flows/a/followers/codex%3Aabc','DELETE',undefined],
    ['/api/offers','GET',undefined],['/api/offers','POST','{"on":false}'],
  ]);
});

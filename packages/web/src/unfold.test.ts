import assert from 'node:assert/strict';
import {test} from 'node:test';
import {applyOps,compilePrompt,normalizeEdge,normalizeNode,promptRoots,readPrompt,type FlowDoc,type Op} from '@aflow/core';
import {createEditHistory} from './editHistory.ts';
import {adopt,settle} from './islands.ts';
import {measure,nodeIndex} from './diagram.ts';
import {foldAll,foldBoard,promptBoard} from './promptBoard.ts';
import {nextValue,switchPiece} from './Pieces.tsx';
import {unfold,type Unfolding} from './unfold.ts';

const empty=(nodes:Parameters<typeof normalizeNode>[0][]=[]):FlowDoc=>({flow:{id:'f',title:'보드',layout:'LR',rev:1,mode:'concept',brainstorm:true,created_at:'',updated_at:''},nodes:nodes.map(normalizeNode),edges:[]});
const text='# Scene\n\n- a small [animal] by the window\n- soft morning light\n\n# Camera\n\n- 85mm lens\n- shallow depth of field, no text';
function overlaps(doc:FlowDoc){
  const sizes=measure(doc),groups=new Map<string,typeof doc.nodes>();let count=0;
  for(const n of doc.nodes)(groups.get(n.group??'')??groups.set(n.group??'',[]).get(n.group??'')!).push(n);
  for(const list of groups.values())list.forEach((a,i)=>list.slice(i+1).forEach(b=>{const s=sizes.get(a.id)!,t=sizes.get(b.id)!;if(a.x<b.x+t.width&&b.x<a.x+s.width&&a.y<b.y+t.height&&b.y<a.y+s.height)count++;}));
  return count;
}

test('글은 한 글자도 잃지 않고 보드가 되고, 겹치지 않게 놓인다',()=>{
  const doc=empty(),board=promptBoard(doc,text),next=applyOps(doc,board.ops),root=promptRoots(next)[0];
  assert.equal(compilePrompt(next,root.id),text);
  assert.equal(overlaps(next),0);
  // 놓인 자리는 캔버스가 다시 읽어도 그대로다.
  assert.deepEqual(adopt(next),[]);
});

test('모두 펼치면 줄을 맞춰 서고, 결과 단계는 오른쪽에 남으며, 접으면 제자리로 온다',()=>{
  const board=promptBoard(empty(),text),folded=applyOps(applyOps(empty(),board.ops),foldAll(applyOps(empty(),board.ops),true));
  const turn=(doc:FlowDoc,shut:boolean)=>applyOps(doc,settle(doc,foldAll(doc,shut))),open=turn(folded,false),box=nodeIndex(open).get(board.folder)!,step=nodeIndex(open).get(board.step)!;
  assert.equal(overlaps(open),0);
  assert.ok(step.x>=box.x+measure(open).get(box.id)!.width);
  // 하나만 열어도 앞에서 이어받는 단계는 그 묶음을 지나 앞에 있다.
  const one=applyOps(folded,settle(folded,[{op:'node.update',id:board.folder,set:{collapsed:false}}]));
  assert.ok(nodeIndex(one).get(board.step)!.x>=nodeIndex(one).get(board.folder)!.x+measure(one).get(board.folder)!.width);
  const again=turn(open,true),spot=(doc:FlowDoc)=>{const n=nodeIndex(doc).get(board.step)!;return [n.x,n.y];};
  assert.deepEqual(spot(again),spot(turn(turn(again,false),true)));
});

test('값을 바꾸거나 빼면 합친 글이 따라 바뀌고 되돌릴 수 있다',()=>{
  const doc=applyOps(empty(),promptBoard(empty(),text).ops),lens=doc.nodes.find(n=>n.answer?.includes('85mm'))!,root=promptRoots(doc)[0];
  const ready=applyOps(doc,[{op:'node.update',id:lens.id,set:{part:{...lens.part!,alts:['35mm lens']}}}]),swapped=applyOps(ready,nextValue(nodeIndex(ready).get(lens.id)!));
  assert.match(compilePrompt(swapped,root.id)!,/35mm lens/);
  assert.equal(compilePrompt(applyOps(swapped,nextValue(nodeIndex(swapped).get(lens.id)!)),root.id),text);
  const without=applyOps(doc,switchPiece(lens));
  assert.doesNotMatch(compilePrompt(without,root.id)!,/85mm/);
  assert.equal(compilePrompt(applyOps(without,switchPiece(nodeIndex(without).get(lens.id)!)),root.id),text);
});

test('펼친 것은 여러 번에 나눠 와도 한 번에 되돌리고, 그사이 고친 것은 남는다',()=>{
  let doc=empty([{id:'mine',kind:'note',title:'내 메모',y:-400}]);
  const history=createEditHistory(()=>{}),edit=(ops:Op[])=>{doc=applyOps(doc,ops);return true;},look=()=>history.observe(doc,edit);
  look();const board=promptBoard(doc,text),lens=[...board.ids.values()].at(-1)!;
  history.apply(board.ops,[],'u');look();
  history.apply([{op:'node.update',id:lens,set:{title:'이름'}}],[],'u');look();
  assert.equal(history.undo(),true);look();
  assert.deepEqual(doc.nodes.map(n=>n.id),['mine']);
  assert.equal(history.redo(),true);look();
  assert.equal(nodeIndex(doc).get(lens)?.title,'이름');
  assert.equal(compilePrompt(doc,board.folder),text);
  // 사이에 사용자가 고치면 그 일은 따로 되돌린다.
  history.apply([{op:'node.update',id:'mine',set:{title:'고침'}}]);look();history.apply([{op:'node.update',id:lens,set:{title:'다시'}}],[],'u');look();
  history.undo();look();assert.equal(nodeIndex(doc).get('mine')?.title,'고침');
  history.undo();look();assert.equal(nodeIndex(doc).get('mine')?.title,'내 메모');
});

/** Unfolds against a stand-in for the model. */
async function grow(start:FlowDoc,source:string,outline:(body:{action:string;[key:string]:unknown})=>unknown,{signal=new AbortController().signal,each}:{signal?:AbortSignal;each?:(doc:FlowDoc)=>void}={}){
  let doc=start;const told:Unfolding[]=[];
  const result=await unfold({doc:()=>doc,apply:(ops:Op[])=>{doc=applyOps(doc,ops);each?.(doc);return true;},api:{outline:async(_:string,body:never)=>outline(body)} as never,tell:now=>told.push(now),signal,fit(){}},source,'rich',{engine:'codex'});
  return {doc,result,told};
}
const model=(body:{action:string;items?:{i:number}[];topics?:unknown})=>body.action==='survey'?{title:'고양이',goal:'창가의 고양이',step:'그리기',makes:'images',sections:[{title:'빛',pieces:body.items!.slice(0,1).map(p=>p.i),topics:['해','그늘']},{title:'새 갈래',pieces:[],topics:['바람']}],left:[]}:
  body.action==='names'?{names:body.items!.map(p=>({i:p.i,name:'이름'+p.i,alts:[]}))}:body.action==='grow'?{topics:(body.topics as string[]).map(topic=>({topic,items:[{name:'항목',text:topic+' 값',alts:['다른 값']},{name:'둘',text:'둘째',alts:[]}]}))}:{links:body.items!.length>1?[{from:0,to:1,kind:'match',why:'함께'}]:[]};

test('세부가 도착할 때마다 자리가 정해져 있고, 보탠 것은 표시된다',async()=>{
  const seen:number[]=[],{doc,result}=await grow(empty([{id:'t',kind:'draft',title:'창가의 고양이 사진'}]),'창가의 고양이 사진',model,{each:doc=>seen.push(overlaps(doc)+adopt(doc).length)});
  assert.ok(seen.every(n=>n===0),seen.join());
  assert.equal(nodeIndex(doc).get('t')?.title,'창가의 고양이 사진');
  assert.equal(doc.nodes.filter(n=>n.answer?.endsWith(' 값')).every(n=>n.part?.by==='model'),true);
  assert.deepEqual([doc.flow.title,result?.failed,doc.nodes.find(n=>n.makes)?.makes?.kind],['보드',0,'images']);
  assert.match(compilePrompt(doc,promptRoots(doc)[0].id)!,/^창가의 고양이 사진[\s\S]*바람 값/);
});

test('다른 내용이 있는 보드의 제목과 목표는 건드리지 않고, 묶음을 지우면 멈춘다',async()=>{
  const mine={...empty([{id:'a',kind:'note',title:'적어 둔 것'}])};mine.flow={...mine.flow,title:'내 보드',goal:'내 목표'};
  const {doc}=await grow(mine,text,model as never);
  assert.deepEqual([doc.flow.title,doc.flow.goal],['내 보드','내 목표']);
  let now=empty(),gone=0;
  await unfold({doc:()=>now,apply:ops=>{now=applyOps(now,ops);return true;},api:{outline:async(_:string,body:{action:string})=>{if(body.action==='survey')now={...now,nodes:[],edges:[]};return model(body as never);}} as never,tell(){},signal:new AbortController().signal,fit(){},gone(){gone++;}},text,'rich',{engine:'codex'});
  assert.equal(now.nodes.length,0);assert.ok(gone>0);
});

test('보드와 노드 이름이 기본 이름과 같아도 원문을 보존한다',async()=>{
  const defaults=['주제','새 보드','New board','新規ボード','新建看板','新增看板','Nuevo tablero','Nouveau tableau'];
  for(const title of defaults){
    const original=empty([{id:'original',title}]);
    original.flow.title=title;
    original.flow.goal='원래 목표';
    const {doc}=await grow(original,title+'\r\n\r\n'+text,model);
    assert.equal(doc.flow.title,title);
    assert.equal(doc.flow.goal,original.flow.goal);
    assert.deepEqual(nodeIndex(doc).get('original'),original.nodes[0]);
  }
});

test('노드가 없는 보드의 제목과 목표도 그대로 남는다',async()=>{
  const original=empty();
  original.flow.title='새 보드';
  original.flow.goal='원래 목표';
  const {doc}=await grow(original,text,model);
  assert.equal(doc.flow.title,original.flow.title);
  assert.equal(doc.flow.goal,original.flow.goal);
  assert.equal(compilePrompt(doc,promptRoots(doc)[0].id),text+'\n\n[빛 · 해]\n- 해 값\n- 둘째\n\n[빛 · 그늘]\n- 그늘 값\n- 둘째\n\n[새 갈래 · 바람]\n- 바람 값\n- 둘째');
});

test('모델이 답하지 않아도 보드는 원문 그대로 남고, 멈추면 더 바꾸지 않는다',async()=>{
  const {doc,result}=await grow(empty(),text,()=>{throw new Error('연결할 수 없습니다');});
  assert.equal(compilePrompt(doc,promptRoots(doc)[0].id),text);
  assert.match(result!.error!,/연결할 수 없습니다/);
  const stop=new AbortController();let writes=0;
  const halted=await grow(empty(),text,body=>{stop.abort();return model(body as never);},{signal:stop.signal,each:()=>{writes++;}});
  assert.deepEqual([writes,halted.result],[1,undefined]);
  assert.ok(readPrompt(text).pieces.length>0);
});

test('그룹을 모두 접으면 가까이 모이고, 펼치면 원래 자리로 돌아온다',()=>{
  const groups=['a','b','c'],open=empty([...groups.map((id,i)=>({id,kind:'group' as const,title:id,x:0,y:i*700,pinned:true})),
    ...groups.flatMap((id,i)=>[0,1,2,3].map(k=>({id:id+k,kind:'note' as const,title:id+k,group:id,x:36,y:76+k*120,order:k,pinned:true}))),
    {id:'step',kind:'agent' as const,title:'모으기',x:500,y:700,pinned:true},{id:'loose',kind:'note' as const,title:'따로',x:900,y:100,pinned:true}]);
  open.edges=groups.map(id=>normalizeEdge({id:id+'>',source:id,target:'step'}));
  const tall=(doc:FlowDoc)=>{const list=groups.map(id=>nodeIndex(doc).get(id)!);return Math.max(...list.map(n=>n.y))-Math.min(...list.map(n=>n.y));};
  const go=(doc:FlowDoc,shut:boolean)=>applyOps(doc,settle(doc,foldBoard(doc,shut))),shut=go(open,true),back=go(shut,false);
  assert.ok(tall(shut)<400,String(tall(shut)));
  assert.equal(overlaps(shut),0);
  for(const n of open.nodes)assert.deepEqual([n.id,nodeIndex(back).get(n.id)!.x,nodeIndex(back).get(n.id)!.y],[n.id,n.x,n.y]);
  // 접어 둔 사이에 옮긴 것이 있으면 옛 자리로 되돌리지 않는다.
  const moved=applyOps(shut,[{op:'node.update',id:'loose',set:{x:nodeIndex(shut).get('loose')!.x+300}}]),kept=go(moved,false);
  assert.equal(nodeIndex(kept).get('loose')!.x,nodeIndex(moved).get('loose')!.x);
  // 고정한 것은 자리만이 아니라 고정도 남는다.
  const held=applyOps(shut,[{op:'node.update',id:'loose',set:{fixed:true}}]),still=nodeIndex(go(held,false)).get('loose')!;
  assert.deepEqual([still.x,still.y,still.fixed],[nodeIndex(shut).get('loose')!.x,nodeIndex(shut).get('loose')!.y,true]);
  // 처음부터 접혀 있던 그룹이 있어도 펼친 뒤 겹치지 않는다.
  const partly=applyOps(open,[{op:'node.update',id:'b',set:{collapsed:true}}]);
  assert.equal(overlaps(go(go(partly,true),false)),0);
  assert.equal(overlaps(kept),0);
});

test('글을 펼치던 중 언어를 바꿔도 모든 후속 요청은 시작 언어를 사용한다', async () => {
  const { makeApi } = await import('./api.ts');
  const { setAppLocale, getAppLocale } = await import('./i18n.ts');
  const original = globalThis.fetch, previous = getAppLocale();
  const requests:{action:string; lang:string|null}[] = [];
  let doc = empty();
  try {
    setAppLocale('en');
    globalThis.fetch = async (_, init) => {
      const body = JSON.parse(String(init?.body));
      requests.push({ action:body.action, lang:new Headers(init?.headers).get('x-anthill-locale') });
      if (body.action === 'survey') setAppLocale('ja');
      return Response.json(model(body));
    };
    await unfold({doc:()=>doc, apply:ops=>{doc=applyOps(doc,ops);return true;}, api:makeApi({actor:'test',token:''}),
      tell(){}, signal:new AbortController().signal, fit(){}}, text, 'rich', {engine:'codex'});
    assert.ok(requests.length > 1 && requests[0].action === 'survey');
    assert.deepEqual([...new Set(requests.map(r=>r.lang))], ['en'], JSON.stringify(requests));
    assert.equal(getAppLocale(), 'ja');
    assert.deepEqual([...new Set(requests.map(r=>r.action))].sort(), ['grow', 'links', 'names', 'survey']);
    // Rich mode appends generated sections. The source block itself must remain exact.
    const result = compilePrompt(doc,promptRoots(doc)[0].id);
    assert.equal(result.slice(0, text.length), text);
    assert.match(result.slice(text.length), /해 값/);
  } finally { globalThis.fetch = original; setAppLocale(previous); }
});

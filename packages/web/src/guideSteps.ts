import {applyOps,arrangeOps,type FlowDoc,type Op,type RunDetail,type Thread} from '@aflow/core';
import {defaultNodeTitles} from './realtime.ts';
import {ui} from './i18n.ts';
import type {Tab} from './workspaceTabs.ts';

/** The board to practise on starts with this one thought. */
export const topicId='n_practice_topic';
export const factsId='n_guide_facts',writeId='n_guide_write',checkId='n_guide_check';
export type GuideStep='add'|'name'|'sibling'|'compose'|'run'|'check'|'comment'|'history'|'end';
export type GuideState={doc:FlowDoc;threads:readonly Thread[];details:readonly RunDetail[]};

/** Stands in for a model, so practising costs nothing. */
export const sampleAnswer='골목 안 2층에 작은 서점이 있습니다. 직접 고른 그림책 300권이 아이와 어른을 함께 맞이합니다. 토요일 오후에는 낭독회에 들러 천천히 머물다 가세요.';

const has=(doc:FlowDoc,id:string)=>doc.nodes.some(n=>n.id===id);
const own=(doc:FlowDoc)=>doc.nodes.filter(n=>![topicId,factsId,writeId,checkId].includes(n.id));
export const drawnAll=(doc:FlowDoc)=>[factsId,writeId,checkId].every(id=>has(doc,id));
export const practised=(details:readonly RunDetail[])=>details.filter(d=>d.snapshot.nodes.some(n=>n.id===writeId));

const named=(doc:FlowDoc)=>own(doc).filter(n=>n.titleLiteral||!defaultNodeTitles.has(n.title.trim()));
/** Added, and still without a name of its own. */
const unnamed=(doc:FlowDoc)=>own(doc).find(n=>!n.titleLiteral&&defaultNodeTitles.has(n.title.trim()));
const card=(id:string)=>'.react-flow__node[data-id="'+id+'"]';
const topic=(doc:FlowDoc)=>doc.nodes.find(n=>n.id===topicId)?.title??ui('동네 서점 소개 글');
const addFirst=(doc:FlowDoc)=>ui('먼저 ‘{0}’을 누르고 **Tab**을 누르세요. 이어지는 노드가 생깁니다.',topic(doc));

/** What stands between ** is what to press. said: what came of it, where a plain "done" would leave that open. */
export const guideSteps:{id:GuideStep;title:string;body:string|((doc:FlowDoc)=>string);tab?:Tab;pick?:string;mark?:string|((doc:FlowDoc)=>string);done?:(s:GuideState)=>boolean;said?:(doc:FlowDoc)=>string}[]=[
  {id:'add',title:'노드 이어 붙이기',body:doc=>ui('‘{0}’을 누르고 **Tab**을 누르세요. 이어지는 노드가 생깁니다.',topic(doc)),
    mark:card(topicId),done:s=>own(s.doc).length>0},
  // Enter saves the name of a node that was picked, and adds another one right after Tab. Both are told as they happen.
  {id:'name',title:'이름 적기',body:doc=>own(doc).length?ui('새 노드를 누르고 ‘가게 분위기’를 적은 뒤 **Enter**를 누르세요. 이름이 저장됩니다.'):addFirst(doc),
    mark:doc=>card((unnamed(doc)??own(doc)[0])?.id??topicId),done:s=>named(s.doc).length>0,
    said:doc=>ui(unnamed(doc)?'이름을 저장했습니다. 이름 없는 노드가 하나 더 있습니다.':'이름을 저장했습니다.')},
  {id:'sibling',title:'옆에 하나 더 만들기',body:doc=>{
    const [first]=named(doc);
    if(!own(doc).length)return addFirst(doc);
    if(unnamed(doc)||named(doc).length>1)return ui('새 노드에 ‘{0}’을 적고 **Shift+Enter**를 누르세요. 이름만 저장됩니다.',ui(first?'추천하는 책':'가게 분위기'));
    return ui('‘{0}’ 노드를 누르고 **Enter**를 누르세요. 바로 옆에 새 노드가 생깁니다.',first.title.trim());
  },mark:doc=>card((unnamed(doc)??named(doc)[0])?.id??topicId),done:s=>named(s.doc).length>1},
  {id:'compose',title:'할 일을 단계로 바꾸기',body:()=>ui('아래 **{0}**를 누르세요. 적은 생각 뒤에 글을 쓰고 확인하는 단계가 이어집니다. 준비된 예시라서 AI를 부르지 않습니다. 내 보드에서는 {1} 탭에 할 일을 적고 **{2}**를 누르면 AI가 단계를 만듭니다.',ui('예시 단계 넣기'),ui('실행'),ui('구성하기')),
    tab:'runs',done:s=>drawnAll(s.doc)},
  {id:'run',title:'실행하기',body:'**실행**을 누르세요. 적어 둔 특징이 다음 단계로 넘어갑니다. 글은 AI 대신 준비된 예시로 채웁니다.',
    tab:'runs',mark:'.goal-actions .primary',done:s=>practised(s.details).some(d=>d.steps.some(x=>x.node_id===writeId&&x.status==='done'))},
  {id:'check',title:'결과를 보고 승인하기',body:'실행 탭에서 글을 읽고 **승인**을 누르세요. 마음에 들지 않으면 거절할 수 있습니다.',
    tab:'runs',mark:'.approval-card .button-row .primary',done:s=>practised(s.details).some(d=>d.steps.some(x=>x.node_id===checkId&&['done','approved','rejected'].includes(x.status)))},
  {id:'comment',title:'의견 남기기',body:()=>ui('이 노드에 의견을 적고 **{0}**을 누르세요. @를 누르면 Codex, Claude, Grok을 부를 수 있습니다. ‘{1}’ 같은 답변 요청 버튼을 누르면 표시된 모델이 답합니다.',ui('주석 등록'),ui('{0} 답변 요청','Codex')),
    tab:'threads',pick:writeId,mark:'#threads-panel textarea',done:s=>s.threads.length>0},
  {id:'history',title:'누가 만들었는지 보기',body:()=>ui('{0} 탭에서 만든 사람과 마지막 수정을 봅니다. 아래의 ‘{1}’와 ‘{2}’에서 이어진 노드와 바뀐 내용을 볼 수 있습니다.',ui('속성'),ui('앞뒤 노드'),ui('수정 이력')),
    tab:'properties',pick:writeId,mark:'.item-byline'},
  {id:'end',title:'다 해 봤습니다',body:'이제 내 주제로 새 보드를 만들어 보세요. 안내는 오른쪽 위 ‘?’에서 다시 볼 수 있습니다.'},
];

/** The three steps a plan would have drawn, going on from what was written before them. A thought nobody was asked to do would hold the run back, so it is kept as a note. */
export function sampleSteps(doc:FlowDoc):Op[]{
  const thoughts=doc.nodes.filter(n=>n.kind==='draft').map((n):Op=>({op:'node.update',id:n.id,set:{kind:'note'}}));
  if(drawnAll(doc))return thoughts;
  const leads=(id:string)=>doc.edges.some(e=>e.source===id)||doc.nodes.some(n=>n.parent===id||n.group===id);
  // An explicit title, legacy data, annotations or a user-drawn connection survive practice.
  const fields=new Set(['id','title','titleLiteral','kind','body','parent','order','x','y','pinned']);
  const empty=new Set(own(doc).filter(n=>{
    if(n.titleLiteral!==false||n.kind!=='draft'||!defaultNodeTitles.has(n.title)||n.body||n.pinned||leads(n.id))return false;
    if(Object.keys(n).some(field=>!fields.has(field)))return false;
    const incoming=doc.edges.filter(e=>e.target===n.id);
    return incoming.length<=1&&incoming.every(e=>e.source===n.parent&&!e.label&&
      Object.keys(e).every(field=>['id','label','source','target'].includes(field)));
  }).map(n=>n.id));
  const kept=doc.nodes.filter(n=>!empty.has(n.id)),topic=has(doc,topicId)?topicId:null;
  // What was thought of last on each branch leads into the writing.
  const ideas=own(doc).filter(n=>!empty.has(n.id)&&!n.group&&(n.kind==='draft'||n.kind==='note')&&!doc.edges.some(e=>e.source===n.id&&e.target!==writeId&&!empty.has(e.target)));
  const outer=kept.filter(n=>!n.group),x=outer.length?Math.min(...outer.map(n=>n.x)):0,y=(outer.length?Math.max(...outer.map(n=>n.y+(n.h??80))):0)+90;
  const at=(i:number)=>doc.flow.layout==='LR'?{x:x+i*240,y}:{x:x+i*40,y:y+i*130};
  // What is still there stays as it is. Only the missing part is put back.
  const nodes:Extract<Op,{op:'node.add'}>[]=[
    {op:'node.add',node:{id:factsId,kind:'note',title:ui('서점의 특징'),body:ui('자랑하고 싶은 점을 적어 주세요.'),answer:ui('골목 안 2층, 직접 고른 그림책 300권, 토요일 낭독회'),parent:topic,...at(1)}},
    {op:'node.add',node:{id:writeId,kind:'agent',agent:'manual',title:ui('소개 글 쓰기'),body:ui('특징을 살려 세 문장으로 소개 글을 쓴다.'),parent:factsId,join:'all',...at(2)}},
    {op:'node.add',node:{id:checkId,kind:'approval',title:ui('내용 확인'),body:ui('소개 글을 읽고 괜찮은지 확인한다.'),parent:writeId,
      outputs:[{id:'p_yes',label:ui('승인'),when:'approved'},{id:'p_no',label:ui('거절'),when:'rejected'}],...at(3)}},
  ];
  const lines:[string,string,string][]=[...(topic?[['e_guide_0',topic,factsId] as [string,string,string]]:[]),['e_guide_1',factsId,writeId],['e_guide_2',writeId,checkId],
    ...ideas.map((n):[string,string,string]=>['e_guide_'+n.id,n.id,writeId])];
  const ops:Op[]=[...[...empty].map((id):Op=>({op:'node.delete',id})),...thoughts.filter(op=>op.op!=='node.update'||!empty.has(op.id)),
    ...nodes.filter(op=>!has(doc,op.node.id!)),
    ...lines.filter(([id,source,target])=>!doc.edges.some(e=>e.id===id||e.source===source&&e.target===target)).map(([id,source,target]):Op=>({op:'edge.add',edge:{id,source,target}}))];
  // One flow, read from one end to the other.
  return [...ops,...arrangeOps(applyOps(doc,ops),{only:[writeId]})];
}

const key='anthill.guide';
export type GuidePlace={flow:string;step:GuideStep};
export function guidePlace():GuidePlace|undefined{
  try{
    const saved=JSON.parse(sessionStorage.getItem(key)??'null') as GuidePlace|null;
    if(saved&&typeof saved.flow==='string'&&guideSteps.some(s=>s.id===saved.step))return saved;
  }catch{ /* Starting over is always possible. */ }
}
export function keepGuide(place?:GuidePlace){
  if(place)sessionStorage.setItem(key,JSON.stringify(place));else sessionStorage.removeItem(key);
}


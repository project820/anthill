import {getAppLocale,ui} from './i18n.ts';
import {usualWorker} from './modelChoice.ts';
import {applyOps,blanksOf,newId,readPrompt,type EdgeType,type FlowDoc,type FlowNode,type Op,type PromptPiece,type PromptRead} from '@aflow/core';
import {GROUP_HEAD,GROUP_PAD,boxes,frameInset,measure,nodeIndex,type Box} from './diagram.ts';
import {freePlace,islandsOf,settle,tidy} from './islands.ts';

/*
 * A long text as a board: one folder for the text, folders for its sections, a note for every thing it says.
 * The folder feeds the step that carries the text out, so what is changed on the board is what is asked for.
 */
export const promptTypes:EdgeType[]=[
  {id:'prompt-fill',name:'채움',description:'이 값이 글 안의 빈칸을 채웁니다.',exec:false,style:{color:'#4fb3a5',pattern:'dotted',width:1.5}},
  {id:'prompt-match',name:'함께 맞춤',description:'한쪽을 바꾸면 다른 쪽도 맞춰야 합니다.',exec:false,style:{color:'#8f86d8',pattern:'dashed',width:1.5}},
  {id:'prompt-when',name:'조건',description:'이 조건일 때만 뒤쪽을 따릅니다.',exec:false,style:{color:'#d8a445',pattern:'dashed',width:1.5}},
  {id:'prompt-clash',name:'부딪힘',description:'두 내용이 서로 어긋납니다. 한쪽을 고르세요.',exec:false,style:{color:'#e06666',pattern:'solid',width:2}},
];
const isFolder=(p:PromptPiece)=>!!p.kids;
export const leavesOf=(list:readonly PromptPiece[]):PromptPiece[]=>list.flatMap(p=>p.kids?leavesOf(p.kids):[p]);

/** Even rows inside every folder, innermost first. Loose notes come before the folders they stand beside in the text only if the text says so. */
export function gridOps(doc:FlowDoc,folders:readonly string[]):Op[]{
  const all:Op[]=[],depth=(id:string)=>{let d=0,at=nodeIndex(doc).get(id)?.group;while(at&&d<64){d++;at=nodeIndex(doc).get(at)?.group;}return d;};
  const kids=new Map<string,FlowNode[]>();
  for(const n of doc.nodes)if(n.group)(kids.get(n.group)??kids.set(n.group,[]).get(n.group)!).push(n);
  const at=new Map<string,{x:number;y:number}>();
  const levels=new Map<number,string[]>();
  for(const id of folders){const d=depth(id);(levels.get(d)??levels.set(d,[]).get(d)!).push(id);}
  let work=doc;
  for(const [,ids] of [...levels].sort((a,b)=>b[0]-a[0])){
    // Sizes are read once for a whole level: folders side by side do not wrap each other.
    const sizes=measure(work),ops:Op[]=[];
    for(const id of ids){
      const list=(kids.get(id)??[]).sort((a,b)=>a.order-b.order),inset=frameInset(nodeIndex(work).get(id)!,work.flow.layout);
      const widest=Math.max(...list.map(n=>sizes.get(n.id)!.width),0),columns=list.length<4?list.length:Math.min(6,Math.max(2,Math.round(Math.sqrt(list.length*1.1))));
      // Lines between folders run in the gaps, so folders stand further apart than notes.
      const gap=list.some(n=>n.kind==='group')?44:GROUP_PAD;
      let x=0,y=0,tall=0;
      list.forEach((n,i)=>{
        const size=sizes.get(n.id)!;
        if(i&&i%columns===0){x=0;y+=tall+gap;tall=0;}
        ops.push({op:'node.update',id:n.id,set:{x:inset.x+x,y:Math.max(inset.y,GROUP_HEAD+16)+y,pinned:true}});
        x+=Math.max(size.width,Math.min(widest,260))+gap;tall=Math.max(tall,size.height);
      });
    }
    work=applyOps(work,ops);all.push(...ops);
  }
  return all;
}

/** Folds or opens every group at once. The folders of a text stand in rows, so they form rows again instead of each pushing the others aside. */
export function foldAll(doc:FlowDoc,collapsed:boolean):Op[]{
  const groups=doc.nodes.filter(n=>n.kind==='group'),fold=groups.filter(g=>!!g.collapsed!==collapsed).map((g):Op=>({op:'node.update',id:g.id,set:{collapsed}})),taken=groups.filter(g=>g.part&&!g.fixed);
  if(!fold.length||!taken.length)return fold;
  const next=applyOps(doc,fold),at=nodeIndex(next);
  const rows=gridOps(next,taken.map(g=>g.id)).filter(o=>{const n=o.op==='node.update'&&at.get(o.id);return n&&!n.fixed&&(n.x!==o.set.x||n.y!==o.set.y);});
  // What stands to the right of such a folder stays to its right, as far away as before, and what it feeds stays level with its middle.
  const before=measure(doc),after=measure(applyOps(next,rows)),beside:Op[]=[];
  for(const n of doc.nodes){
    if(n.group||n.fixed||taken.includes(n))continue;
    const left=taken.filter(g=>!g.group&&n.x>=g.x+before.get(g.id)!.width);
    if(!left.length)continue;
    const x=left.reduce((sum,g)=>sum+after.get(g.id)!.width-before.get(g.id)!.width,0),from=left.find(g=>doc.edges.some(e=>e.source===g.id&&e.target===n.id)),y=from?(after.get(from.id)!.height-before.get(from.id)!.height)/2:0;
    if(x||y)beside.push({op:'node.update',id:n.id,set:{x:Math.round(n.x+x),y:Math.round(n.y+y),pinned:true}});
  }
  return [...fold,...rows,...beside];
}

/** How a board stood before all its groups were folded. */
const stood=new Map<string,{open:FlowDoc;shut:FlowDoc}>();
const spots:(keyof FlowNode)[]=['x','y','pinned','parent','order','room'];
/**
 * Folds every group and draws the rest together: closed groups are small, so the places they had while open are far apart.
 * Opened again, all goes back to where it was, unless something was moved or pinned in the meantime, or a group had been closed all along.
 */
export function foldBoard(doc:FlowDoc,collapsed:boolean,ignored?:ReadonlySet<string>):Op[]{
  const base=foldAll(doc,collapsed),key=doc.flow.id;
  if(!base.length||doc.nodes.some(n=>n.kind==='group'&&n.part))return base;
  if(!collapsed){
    const was=stood.get(key),at=was&&nodeIndex(was.shut),open=was&&nodeIndex(was.open);
    if(!at||!open||doc.flow.layout!==was!.shut.flow.layout||at.size!==doc.nodes.length||doc.nodes.some(n=>{const o=at.get(n.id);return !o||o.group!==n.group||!!o.collapsed!==!!n.collapsed||!!o.fixed!==!!n.fixed||spots.some(k=>JSON.stringify(o[k]??null)!==JSON.stringify(n[k]??null))||!!open.get(n.id)!.collapsed;}))return base;
    const back=doc.nodes.flatMap((n):Op[]=>{const o=open.get(n.id)!,set=Object.fromEntries(spots.filter(k=>JSON.stringify(o[k])!==JSON.stringify(n[k])).map(k=>[k,o[k]??null]));return Object.keys(set).length?[{op:'node.update',id:n.id,set}]:[];});
    const bent=doc.edges.flatMap((e):Op[]=>{const o=was!.open.edges.find(x=>x.id===e.id);return o?.bend&&!e.bend?[{op:'edge.update',id:e.id,set:{bend:o.bend}}]:[];});
    return [...base,...back,...bent];
  }
  const ops=[...base,...settle(doc,base).slice(base.length)];
  let shut=applyOps(doc,ops);
  const add=(more:Op[])=>{ops.push(...more);shut=applyOps(shut,more);};
  const folds=new Set(base.flatMap(o=>o.op==='node.update'?[o.id]:[])),before=boxes(doc),was=new Map(boxes(shut));
  add(tidy(shut,folds,ignored));
  // What is not joined to a group comes along, as far beside the drawing as it was.
  const islands=islandsOf(shut,null,ignored),drawn=islands.filter(i=>i.ids.some(id=>folds.has(id))).flatMap(i=>i.ids),now=boxes(shut);
  if(drawn.length){
    const span=(at:Map<string,Box>,side:'x'|'y',long:'width'|'height')=>[Math.min(...drawn.map(id=>at.get(id)![side])),Math.max(...drawn.map(id=>at.get(id)![side]+at.get(id)![long]))] as const;
    const sx=[span(before,'x','width'),span(now,'x','width')] as const,sy=[span(before,'y','height'),span(now,'y','height')] as const;
    const along=(v:number,[[a,b],[c,d]]:typeof sx)=>v<=a?v+c-a:v>=b?v+d-b:c+(v-a)/(b-a)*(d-c);
    for(const island of islands){
      if(island.ids.some(id=>drawn.includes(id)||nodeIndex(shut).get(id)!.fixed))continue;
      const lead=was.get(island.ids[0])!,dx=Math.round(along(lead.x,sx)-lead.x),dy=Math.round(along(lead.y,sy)-lead.y),mine=new Set(island.ids),at=boxes(shut);
      const free=(dx:number,dy:number)=>!island.ids.some(id=>{const b=at.get(id)!;return shut.nodes.some(n=>!n.group&&!mine.has(n.id)&&(o=>b.x+dx<o.x+o.width+24&&o.x<b.x+dx+b.width+24&&b.y+dy<o.y+o.height+24&&o.y<b.y+dy+b.height+24)(at.get(n.id)!));});
      if((dx||dy)&&free(dx,dy))add(island.ids.map((id):Op=>{const n=nodeIndex(shut).get(id)!;return {op:'node.update',id,set:{x:n.x+dx,y:n.y+dy}};}));
    }
  }
  stood.set(key,{open:doc,shut});
  return ops;
}

export interface PromptBoard {ops:Op[];folder:string;step:string;/** Board ids of the pieces, in the order of the text. */ids:Map<PromptPiece,string>;count:number}
/** Draws the text. Nothing is left out and nothing is made up: the folder says the text again, to the letter. */
/** What the step after a text is called until someone names it. */
export const RESULT_STEP='결과 만들기';
export function promptBoard(doc:FlowDoc,source:string,options:{title?:string;step?:string;agent?:Pick<FlowNode,'agent'|'model'|'effort'>}={},read:PromptRead=readPrompt(source,getAppLocale())):PromptBoard{
  const {title=ui('글'),step=ui(RESULT_STEP),agent}=options;
  const folder=newId('n'),out=newId('n'),ids=new Map<PromptPiece,string>(),adds:Op[]=[],edges:Op[]=[];
  const add=(node:Partial<FlowNode>&{id:string})=>adds.push({op:'node.add',node});
  const spot=freePlace(doc,null,{x:0,y:doc.nodes.some(n=>!n.group)?Math.max(...doc.nodes.filter(n=>!n.group).map(n=>n.y))+160:0},{width:900,height:500});
  add({id:folder,kind:'group',title,x:spot.x,y:spot.y,pinned:true,part:{at:0,lead:'',tail:read.tail,...(read.form==='json'&&{json:'value' as const})}});
  // The same blank is often asked for in several places. It is filled in once.
  const blanks=new Map<string,{name:string;value:string;marks:Set<string>;users:string[]}>();
  const seek=(id:string,text:string)=>{for(const b of blanksOf(text)){const key=b.name.toLowerCase(),had=blanks.get(key)??{name:b.name,value:'',marks:new Set<string>(),users:[]};had.value||=b.value;had.marks.add(b.mark);if(!had.users.includes(id))had.users.push(id);blanks.set(key,had);}};
  const walk=(list:PromptPiece[],group:string)=>list.forEach((p,i)=>{
    const id=newId('n');ids.set(p,id);
    add(isFolder(p)?{id,kind:'group',group,title:p.title,order:i+1,collapsed:true,part:p.part}:{id,kind:'note',group,title:p.title,order:i+1,answer:p.text??'',part:p.part});
    seek(id,isFolder(p)?p.part.lead:p.part.lead+'\n'+(p.text??''));
    if(p.kids)walk(p.kids,id);
  });
  walk(read.pieces,folder);
  if(blanks.size){
    const box=newId('n');
    add({id:box,kind:'group',group:folder,title:ui('빈칸'),order:0,collapsed:true});
    [...blanks.values()].forEach((b,i)=>{
      const id=newId('n');
      add({id,kind:'note',group:box,title:b.name,order:i,answer:b.value,part:{at:-1,lead:'',fills:b.name,marks:[...b.marks]}});
      b.users.forEach(target=>edges.push({op:'edge.add',edge:{id:newId('e'),source:id,target,type:'prompt-fill'}}));
    });
  }
  add({id:out,kind:'agent',title:step,...(options.step===undefined && {promptResult:{source:folder,title:step}}),x:spot.x+1000,y:spot.y,pinned:true,...agent,agent:agent?.agent??usualWorker()});
  edges.push({op:'edge.add',edge:{id:newId('e'),source:folder,target:out}});
  const known=new Set(doc.flow.edge_types?.map(t=>t.id)),types=promptTypes.filter(t=>!known.has(t.id)).map(t=>({...t,name:ui(t.name),description:t.description&&ui(t.description)}));
  const first:Op[]=[...(types.length?[{op:'flow.update' as const,set:{edge_types:[...doc.flow.edge_types??[],...types]}}]:[]),...(doc.flow.arrange==='free'?[]:[{op:'flow.update' as const,set:{arrange:'free' as const}}]),...adds,...edges];
  let work=applyOps(doc,first);
  const places=gridOps(work,work.nodes.filter(n=>n.kind==='group'&&(n.id===folder||adds.some(o=>o.op==='node.add'&&o.node.id===n.id))).map(n=>n.id));
  // Said once: a node arrives where it stays.
  const at=new Map(places.flatMap(o=>o.op==='node.update'?[[o.id,o.set] as const]:[]));
  const placed=first.map((o):Op=>o.op==='node.add'&&at.has(o.node.id)?{op:'node.add',node:{...o.node,...at.get(o.node.id)} as typeof o.node}:o);
  work=applyOps(doc,placed);
  const size=measure(work).get(folder)!,end:Op={op:'node.update',id:out,set:{x:spot.x+size.width+140,y:Math.round(spot.y+size.height/2-32)}};
  return {ops:[...placed,end],folder,step:out,ids,count:adds.length};
}

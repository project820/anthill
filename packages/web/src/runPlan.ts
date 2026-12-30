import {usualWorker} from './modelChoice.ts';
import {applyOps,IMPLICIT_OUTPUT,newId,type Preset,type FlowDoc,type Op,type PlanStep} from '@aflow/core';
import {measure,nodeIndex} from './diagram.ts';
import {gridOps} from './promptBoard.ts';
import {controlOps} from './inputs.ts';
import {resultPortOps} from './field-values.ts';
import {blankTopics,ideaText,updateIdeaText} from './ideaTools.ts';
import {tidy} from './islands.ts';
import {runSteps,setWork} from './work.ts';
import {ui} from './i18n.ts';

/** What the user still has to say before the plan can run. */
export const openAsks=(steps:readonly PlanStep[],answers:Readonly<Record<string,string>>)=>steps.filter(s=>s.who==='write'&&!s.control&&!(answers[s.id]??s.answer??'').trim());

/** The plan in the order it will run. New steps come as they were planned. */
export function inOrder(steps:readonly PlanStep[],doc:FlowDoc,view:FlowDoc):PlanStep[]{
  const at=new Map(runSteps(doc,view).map((n,i)=>[n.id,i]));
  return [...steps].sort((a,b)=>(at.get(a.id)??1e6)-(at.get(b.id)??1e6));
}

/** Draws the plan: one list of edits, so one undo takes all of it back. */
export function planOps(doc:FlowDoc,steps:readonly PlanStep[],answers:Readonly<Record<string,string>>={},presets:readonly Preset[]=[]):Op[]{
  let now=doc;
  const ops:Op[]=[],put=(more:Op[])=>{if(more.length){now=applyOps(now,more);ops.push(...more);}},ids=new Map<string,string>();
  const plannedLines = new Set<string>();
  const linearApprovalDrafts = new Set<string>();
  const line = (source: string, target: string): Op => {
    const id = newId('e');
    plannedLines.add(id);
    return { op: 'edge.add', edge: { id, source, target } };
  };
  const boxes=doc.nodes.filter(n=>!n.group),below=boxes.length?Math.max(...boxes.map(n=>n.y+(n.h??80)))+80:0,left=boxes.length?Math.min(...boxes.map(n=>n.x)):0;
  const blank=new Set(blankTopics(doc));
  let place=0;
  // Ways out of a fork are drawn once the fork has a socket for each result.
  const forks=new Set(steps.filter(s=>s.who==='decision').map(s=>s.id)),later:{source:string;target:string;when?:string}[]=[];
  for(const step of steps){
    if(step.title===undefined)continue;
    const id=newId('n'),along=place++*220;
    ids.set(step.id,id);
    for(const from of step.after??[])if(forks.has(from))later.push({source:ids.get(from)??from,target:id,when:step.when});
    const before=(step.after??[]).filter(from=>!forks.has(from)).map(from=>ids.get(from)??from).filter(from=>nodeIndex(now).has(from));
    put([{op:'node.add',node:{id,kind:'draft',title:step.title,parent:before.find(b=>nodeIndex(now).get(b)?.kind!=='group')??later.find(l=>l.target===id)?.source??null,pinned:false,...(doc.flow.layout==='LR'?{x:left+along,y:below}:{x:left,y:below+along})}},
      ...before.map(source=>line(source,id))]);
  }
  for(const step of steps){
    const id=ids.get(step.id)??step.id;
    if(!nodeIndex(now).has(id)||step.who==='note'&&blank.has(id))continue;
    // Named first, so a new fork does not start out with a yes and a no of its own.
    if(ids.has(step.id)&&step.outcomes)put([{op:'node.update',id,set:{outcomes:step.outcomes}}]);
    const before=nodeIndex(now).get(id)!;
    if(step.who==='approval'&&before.kind==='draft'&&!before.outputs?.length&&!before.savedOutputConditions)
      linearApprovalDrafts.add(id);
    put(setWork(now,id,step.who==='any'?'gate':step.who));
    if(step.who==='any')put([{op:'node.update',id,set:{gate:'or'}}]);
    const node=nodeIndex(now).get(id)!,body=(text:string)=>updateIdeaText(node.body,text);
    if(step.who==='write'&&step.control)put([...controlOps(node,step.control),...(step.ask&&!ideaText(node.body).trim()?[{op:'node.update' as const,id,set:{body:body(step.ask)}}]:[])]);
    else if(step.who==='write'&&node.control?.kind!=='pick'&&node.control?.kind!=='scale'&&!(node.files?.length&&!step.answer))put([{op:'node.update',id,set:{answer:(answers[step.id]??step.answer??(node.control?node.answer:'')??'').trim(),...(step.ask&&!ideaText(node.body).trim()&&{body:body(step.ask)})}}]);
    if(step.who==='approval'&&step.task)put([{op:'node.update',id,set:{body:body(step.task)}}]);
    if(step.who==='agent'||step.who==='decision'){
      const others=(node.tools_allow??[]).filter(t=>t!=='WebSearch');
      put([{op:'node.update',id,set:{body:body(step.task),agent:step.agent??usualWorker(),model:step.model??null,effort:step.effort??null,...((step.makes||node.makes)&&{makes:step.makes??null}),...((step.each||node.each)&&{each:step.each??null}),
        ...((step.web||others.length!==(node.tools_allow?.length??0))&&{tools_allow:step.web?[...others,'WebSearch']:others}),
        ...(step.outcomes&&{outcomes:step.outcomes})}},...(step.outcomes?resultPortOps(now,node,step.outcomes):[])]);
    }
  }
  // A node that was there already may have been given something to wait for.
  for(const step of steps)if(step.title===undefined&&nodeIndex(now).has(step.id))for(const from of step.after??[]){
    const source=ids.get(from)??from;
    if(nodeIndex(now).has(source)&&!now.edges.some(e=>e.source===source&&e.target===step.id))put([line(source,step.id)]);
  }
  // Applying an approval plan to a plain linear draft also plans its sole continuation.
  for(const id of linearApprovalDrafts){
    const outgoing=now.edges.filter(edge=>edge.source===id);
    if(outgoing.length===1&&!outgoing[0].when&&!outgoing[0].source_port)plannedLines.add(outgoing[0].id);
  }
  for(const edge of now.edges){
    if(!plannedLines.has(edge.id)||edge.when||edge.source_port)continue;
    const source=nodeIndex(now).get(edge.source);
    if(source?.kind!=='approval')continue;
    let port=source.outputs?.find(port=>port.when==='approved');
    if(!port){
      port={id:newId('p'),label:ui('승인'),when:'approved'};
      // Keep the implicit socket for manual lines. Their conditions must stay as drawn.
      const outputs=source.outputs?.length?source.outputs:
        now.edges.some(other=>other.source===source.id&&!plannedLines.has(other.id))?[{id:IMPLICIT_OUTPUT,label:''}]:[];
      put([{op:'node.update',id:source.id,set:{outputs:[...outputs,port]}}]);
    }
    // The plan assigns a result socket. Its condition is active only while the source is an approval.
    put([{op:'edge.update',id:edge.id,set:{source_port:port.id}}]);
  }
  // Inputs of one kind stand together, and the group hands them on with one line.
  const folders=new Map<string,string[]>();
  for(const s of steps)if(s.section&&s.title!==undefined&&s.who==='write'&&ids.has(s.id))(folders.get(s.section)??folders.set(s.section,[]).get(s.section)!).push(ids.get(s.id)!);
  const made:string[]=[];
  for(const [title,list] of folders){
    if(list.length<2)continue;
    const id=newId('g'),inside=new Set(list),targets=[...new Set(now.edges.filter(e=>inside.has(e.source)).map(e=>e.target))].filter(t=>list.every(n=>now.edges.some(e=>e.source===n&&e.target===t)));
    const first=nodeIndex(now).get(list[0])!;
    made.push(id);
    put([{op:'node.add',node:{id,kind:'group',title,x:first.x,y:first.y,order:first.order}},...list.map((n,i):Op=>({op:'node.update',id:n,set:{group:id,parent:null,order:i}})),
      ...now.edges.filter(e=>inside.has(e.source)&&targets.includes(e.target)).map((e):Op=>({op:'edge.delete',id:e.id})),...targets.map((target):Op=>({op:'edge.add',edge:{id:newId('e'),source:id,target}})),
      ...now.nodes.filter(n=>n.parent&&inside.has(n.parent)).map((n):Op=>({op:'node.update',id:n.id,set:{parent:null}}))]);
  }
  if(made.length){
    put(gridOps(now,made));
    let y=below;
    const sizes=measure(now);
    for(const id of made){put([{op:'node.update',id,set:{x:left,y,pinned:true}}]);y+=sizes.get(id)!.height+48;}
  }
  // The empty topic of a new board has done its part.
  if(ids.size)put(blankTopics(now).filter(id=>steps.every(s=>s.id!==id||s.who==='note')&&nodeIndex(doc).has(id)).map((id):Op=>({op:'node.delete',id})));
  for(const {source,target,when} of later){
    if(!nodeIndex(now).has(source))continue;
    const port=nodeIndex(now).get(source)!.outputs?.find(p=>p.when===when);
    put([{op:'edge.add',edge:{id:newId('e'),source,target,...(port&&{source_port:port.id})}}]);
  }
  if(presets.length)put([{op:'flow.update',set:{presets:[...(doc.flow.presets??[]),...presets.map(p=>({...p,values:Object.fromEntries(Object.entries(p.values).map(([k,v])=>[ids.get(k)??k,v]))}))]}}]);
  if(ids.size)put(tidy(now,new Set([...ids.values()].filter(id=>!nodeIndex(now).get(id)?.group))));
  return ops;
}

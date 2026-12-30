import {controlSays,isDrawn,newId,onScale,type Control,type FlowDoc,type FlowNode,type Op,type PickControl,type Preset} from '@aflow/core';

/** A control and what the node says by it always change together. */
export const controlOps=(node:FlowNode,control:Control|null):Op[]=>[{op:'node.update',id:node.id,set:control?{control,...(control.kind!=='file'&&control.kind!=='text'&&{answer:controlSays(control)})}:{control:null}} as Op];
/** Done one by one, the steps right after it have to know. */
export function eachOps(doc:FlowDoc,node:FlowNode,on:boolean):Op[]{
  if(node.control?.kind!=='pick')return [];
  const {each,...rest}=node.control,next=followers(doc,node),byId=new Map(doc.nodes.map(n=>[n.id,n])),{many,...single}=rest;
  // What is told apart stays apart up to the step that draws it.
  const draws=new Set([...next].flatMap(id=>{const n=byId.get(id);return n&&!isDrawn(n.makes)?[...followers(doc,n)].filter(t=>isDrawn(byId.get(t)?.makes)):[];}));
  return [...controlOps(node,on?{...rest,many:true,each:true}:{...single,picked:rest.picked.slice(0,1)}),...doc.nodes.filter(n=>(next.has(n.id)||draws.has(n.id))&&n.kind==='agent'&&!!n.each!==on).map((n):Op=>({op:'node.update',id:n.id,set:{each:on||null} as Partial<FlowNode>}))];
}
/** The steps a node hands on to, by its own line or by that of a group around it. */
export function followers(doc:FlowDoc,node:FlowNode):Set<string>{
  const from=new Set<string>();
  for(let at:FlowNode|undefined=node;at&&!from.has(at.id);at=at.group?doc.nodes.find(n=>n.id===at!.group):undefined)from.add(at.id);
  return new Set(doc.edges.filter(e=>from.has(e.source)&&!from.has(e.target)).map(e=>e.target));
}
export const picking=(c:PickControl,at:number):PickControl=>({...c,picked:c.many?c.picked.includes(at)?c.picked.filter(i=>i!==at):[...c.picked,at].sort((a,b)=>a-b):c.picked[0]===at?[]:[at]});
export const anyOf=(c:PickControl,random=Math.random):PickControl=>{const others=c.options.map((_,i)=>i).filter(i=>c.picked.length!==1||i!==c.picked[0]);return others.length?{...c,picked:[others[Math.floor(random()*others.length)]]}:c;};
export const inputNodes=(doc:FlowDoc)=>doc.nodes.filter(n=>n.kind==='note'&&n.answer!==undefined&&!n.part&&(n.control||n.files?.length||n.group&&doc.nodes.some(o=>o.group===n.group&&o.control))).sort((a,b)=>a.order-b.order||a.y-b.y||a.x-b.x);
export const shuffleOps=(doc:FlowDoc,random=Math.random):Op[]=>inputNodes(doc).flatMap(n=>n.control?.kind==='pick'&&!n.control.locked?controlOps(n,anyOf(n.control,random)):[]);
export function presetOps(doc:FlowDoc,preset:Preset):Op[]{
  return Object.entries(preset.values).flatMap(([id,value]):Op[]=>{
    const node=doc.nodes.find(n=>n.id===id),control=node?.control;
    if(!node||node.answer===undefined||control?.locked)return [];
    if(control?.kind==='pick'&&value.picked){const picked=control.options.flatMap((o,i)=>value.picked!.includes(o.name)?[i]:[]);return picked.length||!value.picked.length?controlOps(node,{...control,picked:control.many?picked:picked.slice(0,1)}):[];}
    if(control?.kind==='scale'&&value.value!==undefined)return controlOps(node,{...control,value:onScale(control,value.value)});
    return !control&&value.answer!==undefined?[{op:'node.update',id,set:{answer:value.answer}}]:[];
  });
}
export const presetOf=(doc:FlowDoc,name:string):Preset=>({id:newId('p'),name,values:Object.fromEntries(inputNodes(doc).flatMap(({id,control}):[string,Preset['values'][string]][]=>control?.kind==='pick'?[[id,{picked:control.picked.flatMap(i=>control.options[i]?.name??[])}]]:control?.kind==='scale'?[[id,{value:control.value}]]:[]))});

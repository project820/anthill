import type {FlowDoc,FlowEdge} from '@aflow/core';
import {isInside,nodeIndex} from './diagram.ts';

export type Direction='before'|'after';
/** via: the group whose line brings the two together. */
export type Neighbour={id:string;via?:string;label?:string};
type Lines={before:Map<string,FlowEdge[]>;after:Map<string,FlowEdge[]>;inside:Map<string,string[]>};

const known=new WeakMap<FlowDoc,Lines>();
function linesOf(doc:FlowDoc):Lines{
  const saved=known.get(doc);
  if(saved)return saved;
  const lines:Lines={before:new Map(),after:new Map(),inside:new Map()};
  const add=<T,>(map:Map<string,T[]>,key:string,value:T)=>{const list=map.get(key);if(list)list.push(value);else map.set(key,[value]);};
  for(const e of doc.edges){add(lines.before,e.target,e);add(lines.after,e.source,e);}
  for(const n of doc.nodes)if(n.group)add(lines.inside,n.group,n.id);
  known.set(doc,lines);
  return lines;
}
function family(doc:FlowDoc,id:string){
  const all=new Set([id]),{inside}=linesOf(doc);
  for(const at of all)for(const child of inside.get(at)??[])all.add(child);
  return all;
}

/** What a node leans on, or what leans on it, one line away. A line to a group counts for everything in it. */
export function neighbours(doc:FlowDoc,id:string,direction:Direction):Neighbour[]{
  const lines=linesOf(doc)[direction],index=nodeIndex(doc),own=family(doc,id),found=new Map<string,Neighbour>();
  const other=(e:FlowEdge)=>direction==='before'?e.source:e.target;
  const add=(e:FlowEdge,via?:string)=>{const to=other(e);if(index.has(to)&&!found.has(to))found.set(to,{id:to,...(via&&{via}),...(e.label.trim()&&{label:e.label.trim()})});};
  // The line from a group to what is in it only carries on what came into the group.
  for(const at of own)for(const e of lines.get(at)??[])if(!own.has(other(e))&&!isInside(doc,id,other(e)))add(e);
  const climbed=new Set<string>();
  for(let up=index.get(id)?.group;up&&!climbed.has(up);up=index.get(up)?.group){
    climbed.add(up);
    for(const e of lines.get(up)??[]){const to=other(e);if(to!==up&&!isInside(doc,to,up)&&!isInside(doc,up,to))add(e,up);}
  }
  return [...found.values()];
}

/** Everything a change could have come from, or could reach. */
export function reach(doc:FlowDoc,id:string,direction:Direction):string[]{
  const own=family(doc,id),seen=new Set<string>(),todo=[id];
  for(let at=todo.pop();at!==undefined;at=todo.pop())
    for(const {id:next} of neighbours(doc,at,direction))if(!seen.has(next)&&!own.has(next)){seen.add(next);todo.push(next);}
  return [...seen];
}


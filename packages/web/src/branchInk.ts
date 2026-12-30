import type {FlowDoc,FlowEdge,Theme} from '@aflow/core';
import {readable,wireInk} from './canvasTheme.ts';

/*
 * One color per branch, so lines that meet or cross can be told apart.
 * A branch keeps its color for as long as it runs on alone: through a step with one line in and out it goes on, and where
 * lines come together or part a new one begins. A plain chain stays in the quiet ink of the board.
 */
const hues={
  dark:['#f0b866','#8fd19e','#c3a6ff','#ff9d8a','#6fd3c4','#d9d27a','#8db4ff'],
  light:['#a86400','#2c7d46','#7446c9','#c2452f','#0b7d72','#756c00','#2f62d0'],
};
export function branchInks(theme:Theme){
  return [wireInk(theme),...hues[theme.dark?'dark':'light'].map(color=>readable(color,theme.canvas,3))];
}

/** Which branch every line belongs to, numbered in the order the branches were drawn. */
export function branchesOf({flow,nodes,edges}:FlowDoc):Map<string,number>{
  const known=new Set(nodes.map(n=>n.id)),asides=new Set(flow.edge_types?.filter(t=>!t.exec).map(t=>t.id));
  const lines=edges.filter(e=>known.has(e.source)&&known.has(e.target)&&!(e.type&&asides.has(e.type)));
  const into=new Map<string,FlowEdge[]>(),out=new Map<string,FlowEdge[]>();
  const put=(map:typeof into,id:string,e:FlowEdge)=>(map.get(id)??map.set(id,[]).get(id)!).push(e);
  for(const e of lines){put(into,e.target,e);put(out,e.source,e);}
  const result=new Map<string,number>();
  let branches=0;
  for(const line of lines){
    // What was walked once is known from then on, so a long chain is walked only once.
    let at=line;
    const seen=new Set<string>();
    while(!result.has(at.id)&&!seen.has(at.id)){
      seen.add(at.id);
      const before=into.get(at.source);
      if(before?.length!==1||out.get(at.source)!.length!==1)break;
      at=before[0];
    }
    const branch=result.get(at.id)??branches++;
    for(const id of seen)result.set(id,branch);
  }
  return result;
}

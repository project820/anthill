import type {FlowEdge} from '@aflow/core';
import type {Target} from './diagram.ts';

// A click persists across mouse movement. Hover only previews a different path.
export function edgeFocus(edge:Pick<FlowEdge,'id'|'source'|'target'>,selection:Target|null,picked:string[]){
  if(picked.length>1)return picked.includes(edge.source)||picked.includes(edge.target);
  if(selection?.type==='edge')return selection.id===edge.id;
  const id=picked[0]??selection?.id;
  return edge.source===id||edge.target===id;
}

export function flowPalette(dark:boolean){
  return {
    '--flow-triangle':dark?'#00caff':'#0055ed',
    '--run-triangle':dark?'#2de5ff':'#004ce0',
    '--flow-active':dark?'#ff4798':'#da0059',
    '--run-active':dark?'#ff74b6':'#b60050',
    '--selected-wire':dark?'#de76aa':'#b51c61',
  };
}

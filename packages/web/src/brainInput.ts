import type {BrainLens,BrainTurn,FlowNode,Point} from '@aflow/core';

export function brainAnchor(nodes:FlowNode[],selection:Point|null){
  if(selection?.type!=='node')return;
  return nodes.find(n=>n.id===selection.id);
}

// Persist the request ID until the server acknowledges it, including across a reload.
type PendingInput={requestId:string;identity:string};
export function requestFor(before:string,manual:boolean,targetId:string,text:string,lens:BrainLens,context?:{structure:boolean;request:import('@aflow/core').BrainRequest;focus?:import('@aflow/core').BrainFocus;stage?:import('@aflow/core').BrainStage}):PendingInput{
  const identity=JSON.stringify([manual,targetId,context?.structure?text:text.trim(),manual?null:lens,manual?null:context]);
  try{
    const saved=JSON.parse(before);
    if(saved?.identity===identity&&typeof saved.requestId==='string'&&/^[a-z0-9-]{36}$/i.test(saved.requestId))return saved;
  }catch{/* New or invalid session entry. */}
  return {requestId:crypto.randomUUID(),identity};
}

import type {FlowDoc,FlowNode} from './types.ts';

export function emptyBrain(doc:FlowDoc,target:FlowNode|undefined,turns:BrainTurn[]){
  return !!doc.flow.brainstorm&&!turns.length&&doc.nodes.length===1&&target?.title==='첫 생각'
    &&!target.body&&doc.flow.title==='첫 생각';
}

/** What can be thought about further. A thought stays one after somebody was asked to do it. */
export const thinkable=(node:Pick<FlowNode,'kind'>)=>['draft','note','agent','approval','decision','task'].includes(node.kind);
/** The local CLIs that can answer. Without one, a saved request went to Codex. */
export const brainAgents=['codex','claude','grok'] as const;
export type BrainAgent=typeof brainAgents[number];
export const brainEfforts=['low','medium','high','xhigh','max'] as const;
export type BrainEffort=typeof brainEfforts[number];
/** An empty model is the CLI's own default. */
export type BrainConfig={agent?:BrainAgent;model:string;effort:BrainEffort;locked:boolean};
export type BrainRequest={agent?:BrainAgent;model:string;effort:BrainEffort;reason:'board'|'once'|'review'};
export const defaultBrain:BrainConfig={model:'gpt-6.3-astra',effort:'high',locked:true};
export type BrainMark='none'|'question'|'risk'|'alternative'|'discussion';
// All indexes refer to this outline. A link cites one of the source parts as its basis.
export type BrainFocus={turnId:string;start:number;end:number};
export type BrainStage={turnId:string;step:number;link?:number};
export type BrainReference={turnId:string;from:string;to:string};
export type BrainPortRoute={turnId:string;link:number;step:number;nodeId:string};
export type BrainStep={title:string;actor:string;parts:number[]};
export type BrainLink={from:number;to:number;label:string;basis:number};
export type BrainGraph={steps:BrainStep[];links:BrainLink[]};
export type OutlinePart={title:string;quote:string;parent:number;mark:BrainMark;comment:string};
export type BrainOutline={title:string;parts:OutlinePart[]};
export type MappedPart=OutlinePart & {nodeId:string;edgeId:string;decision?:'keep'|'discuss';detached?:boolean;detachedDecision?:'keep'|'discuss'};
export type MappedOutline={title:string;parts:MappedPart[];appliedRev:number;undone?:boolean};
export type BrainLens='explore'|'challenge'|'narrow';
export type BrainKind='idea'|'question'|'risk'|'test';
export type BrainIdea={kind:BrainKind;title:string;why:string};
export type BrainOutput={reply:string;understanding:string;ideas:BrainIdea[];outline?:BrainOutline;graph?:BrainGraph};
export type BrainCandidate=BrainIdea & {id:string;status:'open'|'held'|'adopted';nodeId?:string;edgeId?:string;adoptedRev?:number;detachedAdoption?:{nodeId:string;edgeId:string;adoptedRev:number}};
export type BrainTurn={
  id:string; targetId:string; targetTitle:string; rev:number; text:string; lens:BrainLens;
  status:'pending'|'done'|'error'|'canceled'|'stale'; reply:string; understanding:string;
  request?:BrainRequest;structure?:boolean;focus?:BrainFocus;stage?:BrainStage;outline?:MappedOutline;graph?:BrainGraph;previousGraph?:BrainGraph;sourceTurn?:string;
  detachedGraph?:BrainGraph;detachedReferences?:BrainReference[];detachedRoutes?:BrainPortRoute[];
  manual?:boolean;ideas:BrainCandidate[]; error?:string; createdAt:string;
};
export type BrainState={
  version:number;turns:BrainTurn[];config?:BrainConfig;routes?:BrainPortRoute[];references?:BrainReference[];
  /** Sent along, never saved: what answers on a board without a choice of its own. */
  defaults?:BrainConfig;
  /** Keep protecting replaced labels after their graphs have gone away. */
  retiredLinkLabels?:string[];
};
export type BrainCommand=(
  |{action:'config';config:BrainConfig|null}
  |{action:'reference';turnId:string;from:string;to:string;enabled:boolean}
  |{action:'route';turnId:string;link:number;step:number;nodeId:string|null}
  |{action:'renameLink';turnId:string;link:number;label:string;previous:string}
  |{action:'mark';turnId:string;nodeId:string;decision:'keep'|'discuss'|'open'}
  |{action:'undoOutline';turnId:string}
  |{action:'ask';targetId:string;text:string;lens:BrainLens;requestId:string;deep?:boolean;structure?:boolean;sourceTurn?:string;focus?:BrainFocus;stage?:BrainStage;expected?:BrainRequest}
  |{action:'write';targetId:string;text:string;requestId:string}
  |{action:'cancel';turnId:string}
  |{action:'adopt'|'hold'|'restore'|'undo';turnId:string;ideaId:string}
) & {rev:number;version:number};
export type BrainInput={
  request?:BrainRequest;structure?:boolean;
  sourceParts?:OutlinePart[];
  focus?:{quote:string;before:string;after:string};
  stage?:{step:number;actor:string;title:string;basis:number;link?:number;
    adjacent:(BrainLink & {link:number;actor:string;title:string})[]};
  decisions?:{title:string;decision:'keep'|'discuss';comment:string}[];
  topic:string; target:{title:string;body:string;path:string[]}; text:string;lens:BrainLens;
  recent:{target:string;text:string;reply:string;accepted:string[];held:string[]}[];
  neighbors:string[];
};
export type BrainGenerator=(input:BrainInput,signal:AbortSignal)=>Promise<BrainOutput>;
export function brainRequest(config:BrainConfig,lens:BrainLens,deep=false):BrainRequest{
  const review=!config.locked&&config.model==='gpt-6.3-astra'&&lens!=='explore'&&config.effort!=='xhigh';
  return {...(config.agent&&config.agent!=='codex'&&{agent:config.agent}),model:config.model,effort:deep||review?'xhigh':config.effort,reason:deep?'once':review?'review':'board'};
}
/** A board follows the personal choice unless it has its own. A choice that answers by hand cannot suggest branches. */
export function brainChoice(choice?:{agent:string;model:string|null;effort:string|null}|null,
  /** What this Mac has: the program that answers when none was chosen, and the model Codex is asked for. */
  mac:{agent?:BrainAgent;codex?:string}={}):BrainConfig{
  const chosen=brainAgents.find(a=>a===choice?.agent),agent=chosen??mac.agent??'codex',codex=mac.codex??defaultBrain.model;
  if(!chosen)return agent==='codex'?{...defaultBrain,model:codex}:{agent,model:'',effort:defaultBrain.effort,locked:true};
  const effort=brainEfforts.find(e=>e===choice?.effort)??defaultBrain.effort;
  return {...(agent!=='codex'&&{agent}),model:choice?.model??(agent==='codex'?codex:''),effort,locked:true};
}
export const brainKinds:Record<BrainKind,string>={idea:'제안',question:'질문',risk:'걸림돌',test:'확인 방법'};

// A received input may be reassigned without moving the module's conversation.
// Never derive a discussion target from the current selection or a display name.
export function moduleNode(source:BrainTurn,turns:BrainTurn[],map:string,step:number,link?:number){
  if(!Number.isInteger(step)||step< -1||step>15||!source.outline||source.outline.undone||source.status!=='done')return;
  const plan=turns.findLast(t=>(t.id===source.id||t.sourceTurn===source.id)&&t.status==='done'&&t.graph);
  if((plan??source).createdAt!==map||source.outline.parts.some(p=>p.detached))return;
  if(!plan&&turns.some(t=>(t.id===source.id||t.sourceTurn===source.id)&&t.previousGraph))return;
  if(link===undefined&&step===-1)return source.targetId;
  const graph=plan?.graph;
  let part=graph?graph.steps[step]?.parts[0]:step;
  if(link!==undefined){
    if(!Number.isInteger(link)||link<0||!graph?.steps[step])return;
    const branch=graph.links[link];
    if(!branch||branch.from!==step)return;
    part=branch.basis;
  }
  if(part===undefined)return;
  const row=source.outline.parts[part];
  return row&&!row.detached?row.nodeId:undefined;
}

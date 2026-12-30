import {readPlaces} from './boardLayout.ts';
import {boardCaptions,publicCanvasOps} from './boardCaptions.ts';
import type {BrainTurn} from './brainstorm.ts';
import {settle,tidy,turnFlow,type Ignored} from './islands.ts';
import type {FlowDoc,LayoutDir,Op} from './types.ts';

/** The board with the names it shows. A frame is as wide as they need. */
export function namedBoard(doc:FlowDoc,turns:readonly BrainTurn[]=[]):FlowDoc{
  const board=boardCaptions(doc,turns);
  if(!board.nodes.some(n=>n.displayTitle))return board;
  return {...board,nodes:board.nodes.map(n=>n.displayTitle?{...n,title:n.displayTitle}:n)};
}

/** The lines that only repeat the outline of a text. */
export const outlineLines=(turns:readonly BrainTurn[]):Ignored=>new Set(turns.flatMap(t=>t.outline?.parts.map(p=>p.edgeId)??[]));
/** Once a flow is drawn, those lines no longer shape the board. */
export const ignoredLines=(doc:FlowDoc|undefined,outline:Ignored):Ignored|undefined=>doc?.edges.some(e=>e.branchRef)?outline:undefined;

export interface Arranging{/** Just the flows that these nodes are in. Not when the direction changes: that turns the whole board. */only?:Iterable<string>;layout?:LayoutDir}
/** Whether this turns the flow the other way. */
export const turning=(doc:FlowDoc,{layout}:Arranging)=>!!layout&&layout!==doc.flow.layout;
/** Evens out a board as it is shown, before what is around gives way. Nothing when it already is. */
export const arrangeOps=(shown:FlowDoc,how:Arranging,ignored?:Ignored):Op[]=>
  turning(shown,how)?turnFlow(shown,how.layout!,ignored):tidy(shown,how.only&&new Set(how.only),ignored);

/** A stored board as the screen shows it. read: what has to be saved for that. */
export function readStored(doc:FlowDoc,turns:readonly BrainTurn[]=[]){
  const said=doc.flow.brainstorm?turns:[],board=namedBoard(doc,said),ignored=ignoredLines(board,outlineLines(said));
  const {ops,doc:shown}=readPlaces(board,ignored),pub=(from:FlowDoc,edit:Op[])=>publicCanvasOps(from,edit,said);
  return {shown,ignored,pub,read:pub(board,ops)};
}
/** Everything that the button saves on a stored board. Nothing when it has nothing to do. */
export function arrangeStored(doc:FlowDoc,how:Arranging,turns:readonly BrainTurn[]=[]):{ops:Op[];shown:FlowDoc}{
  const {shown,ignored,pub,read}=readStored(doc,turns),ops=arrangeOps(shown,how,ignored);
  return {shown,ops:ops.length?[...read,...pub(shown,settle(shown,ops,ignored))]:[]};
}

import type {FlowDoc,Op} from '@aflow/core';
import {readPlaces} from './diagram.ts';

const isBoard=(doc:FlowDoc)=>doc.flow.mode==='concept'&&!!doc.flow.brainstorm;
/**
 * There is one kind of board. A flow that was drawn for running keeps its
 * nodes, lines and sockets, and opens like any other with the places it had.
 */
export const asBoard=(doc:FlowDoc):FlowDoc=>{
  if(isBoard(doc))return doc;
  const {doc:placed}=readPlaces(doc);
  return {...placed,flow:{...placed.flow,mode:'concept',brainstorm:true}};
};
/** What to save so that the board stays that way. */
export const renewal=(doc:FlowDoc):Op[]=>isBoard(doc)?[]:[...readPlaces(doc).ops,{op:'flow.update',set:{mode:'concept'}}];

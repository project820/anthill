import type {FlowNode} from '@aflow/core';
import {clusterIndex} from './clusterIndex.ts';
import type {BoardSource} from './unifiedPlan.ts';

/** The passages of the original text that a generated step came from. */
export function sourcesOf(board?:BoardSource){
  if(!board)return ()=>[];
  const index=clusterIndex(board.source,board.groups),map=(board.plan??board.source).createdAt;
  return (n:FlowNode)=>n.stageRef?.map===map?index.modules.filter(m=>index.moduleOwners[m.index]===n.stageRef!.step):[];
}
export type SourcesOf=ReturnType<typeof sourcesOf>;

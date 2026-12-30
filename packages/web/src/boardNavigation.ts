import type {Flow} from '@aflow/core';
import type {Project} from './Projects.tsx';

export type ProjectView={path:string;session?:string;archive?:boolean};
export type ReturnPoint={id:string; view:ProjectView|null};

export function boardReturn(state:Record<string,unknown>|null,active:string|null){
  // Picking a board in the sidebar reuses the previous history entry.
  const {run,...rest}=state??{};
  return {...rest,returnBoard:active};
}

export function canPopBoard(active:string|null,board:string|undefined,next:string|null,navigate:()=>boolean,leave:()=>boolean){
  // Leaving a board checks pending edits as well as unsent messages.
  if(next===null&&board&&board!==active)return leave();
  return next===null||navigate();
}

export function validReturnPoints(rows:ReturnPoint[]){
  return Array.isArray(rows)&&rows.every(row=>row&&typeof row.id==='string'&&
    (row.view===null||typeof row.view?.path==='string'&&
    (row.view.session===undefined||typeof row.view.session==='string')&&
    (row.view.archive===undefined||typeof row.view.archive==='boolean')));
}

export function returnView(row:ReturnPoint,projects:Project[]){
  const {view,id}=row;
  if(!view)return null;
  const project=projects.find(p=>p.path===view.path&&p.links.some(link=>link.flow_id===id));
  if(!project)return null;
  if(view.session&&!project.activity.some(a=>a.id===view.session))return {...view,session:undefined};
  return view;
}

// Build the sidebar in one pass over memberships and one over the ordered board list.
export function groupBoards(projects:Project[],flows:Flow[]){
  const owner=new Map<string,Project>(),primary=new Set<string>(),known=new Set<string>();
  const boards=new Map<Project,Flow[]>(),unassigned:Flow[]=[];
  for(const project of projects){
    boards.set(project,[]);
    for(const link of project.links){
      if(owner.has(link.flow_id))continue;
      owner.set(link.flow_id,project);
      if(link.primary)primary.add(link.flow_id);
    }
  }
  for(const flow of flows){
    known.add(flow.id);
    const p=owner.get(flow.id);
    (p?boards.get(p)!:unassigned).push(flow);
  }
  return {owner,primary,known,boards,unassigned};
}

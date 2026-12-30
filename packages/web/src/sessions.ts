import { localeTag, tr, type AppLocale } from '@aflow/core';
import { getAppLocale, ui } from './i18n.ts';

export const projectNumber=(value:number,options?:Intl.NumberFormatOptions,locale=getAppLocale())=>
  new Intl.NumberFormat(localeTag(locale),options).format(value);
export function projectDate(at:string,options:Intl.DateTimeFormatOptions,locale=getAppLocale()){
  const date=new Date(at);
  return Number.isNaN(date.getTime())?'':new Intl.DateTimeFormat(localeTag(locale),options).format(date);
}
export const projectStamp=(at:string)=>projectDate(at,{month:'numeric',day:'numeric',hour:'numeric',minute:'2-digit',hourCycle:getAppLocale()==='ko'?'h23':undefined});

export type SessionRow = {
  id:string; harness:'codex'|'claude'; event:string;status:string;at:string; count:number;
  trail?:{event:string;at:string}[];
  title?:string; titleSource?:'codex'|'claude'|'agent';parentId?:string;role?:string;nickname?:string;startedAt?:string;
};

const activities:Record<string,string> = {
  shell:'명령 실행',read:'파일 읽기',edit:'편집',write:'파일 쓰기',search:'검색',fetch:'자료 조회',
  agent:'위임',skill:'스킬',javascript:'도구 사용',mcp:'앱 연결',tool:'도구 사용',start:'시작',user:'요청',
  complete:'응답 완료',abort:'중단됨',assistant:'응답',result:'결과 수신',
};
export const activityName=(id:string)=>ui(Object.hasOwn(activities,id)?activities[id]:'활동');
const roles:Record<string,string>={
  'cx-review':'검토', 'cx-hard':'분석', 'cx-hard-alt1':'분석', 'cx-hard-alt2':'분석',
  'cx-build':'구현', 'cx-build-lite':'구현', 'cx-build-pro':'구현', 'cx-explore':'조사',
};
export const harnessName=(row:SessionRow)=>row.harness==='codex'?'Codex':'Claude Code';

export function sessionLabel(row:SessionRow,locale=getAppLocale()) {
  if(row.title?.trim() && row.titleSource!=='agent') return row.title.trim();
  if(row.role || row.nickname || row.parentId){
    const role=row.role
      ? Object.hasOwn(roles,row.role) ? tr(locale,roles[row.role]) : row.role
      : tr(locale,'하위 작업');
    return role+' · '+(row.nickname || row.id.slice(0,5));
  }
  return tr(locale,'제목 없는 대화 · {0}',row.id.slice(0,5));
}

export function distinctLabels(rows:SessionRow[],locale=getAppLocale()) {
  const counts=new Map<string,number>();
  for(const row of rows){
    const label=sessionLabel(row,locale);
    counts.set(label,(counts.get(label)??0)+1);
  }
  return (row:SessionRow)=>{
    const label=sessionLabel(row,locale);
    return (counts.get(label)??0)>1 ? label+' · '+row.id.slice(0,6) : label;
  };
}

export function sessionGroups(rows:SessionRow[]) {
  const byId=new Map(rows.map(row=>[row.id,row]));
  const children=new Map<string,SessionRow[]>();
  const roots:SessionRow[]=[];
  for(const row of rows) {
    if(!row.parentId || !byId.has(row.parentId) || row.id===row.parentId) roots.push(row);
    else {
      const list=children.get(row.parentId)??[];
      list.push(row);children.set(row.parentId,list);
    }
  }
  const seen=new Set<string>();
  const groups:{root:SessionRow;children:SessionRow[];at:string}[]=[];
  // Walk actual parent IDs, never infer a link from timing or a shared name.
  for(const root of [...roots,...rows]) {
    if(seen.has(root.id))continue;
    seen.add(root.id);
    const group={root,children:[] as SessionRow[],at:root.at};
    const stack=[...(children.get(root.id)??[])].reverse();
    while(stack.length) {
      const child=stack.pop()!;
      if(seen.has(child.id))continue;
      seen.add(child.id);
      group.children.push(child);
      if(child.at>group.at)group.at=child.at;
      stack.push(...[...(children.get(child.id)??[])].reverse());
    }
    groups.push(group);
  }
  return groups.sort((a,b)=>b.at.localeCompare(a.at));
}

export type SessionBranch={row:SessionRow; branches:SessionBranch[]; selected:boolean};

export function sessionTree(groups:ReturnType<typeof sessionGroups>,term:string,selectedId?:string,locale:AppLocale=getAppLocale()) {
  const query=term.trim().normalize('NFC').toLowerCase();
  const visible:SessionBranch[]=[];
  const byId=new Map<string,SessionBranch>();
  let first:SessionRow|undefined;
  for(const {root,children} of groups){
    const rows=[root,...children];
    const matched=rows.filter(row=>sessionLabel(row,locale).normalize('NFC').toLowerCase().includes(query));
    if(!matched.length)continue;
    first??=matched[0];
    // Keep the actual path to each match, including intermediate parents.
    const keep=new Set(matched.includes(root)?rows.map(r=>r.id):matched.map(r=>r.id));
    for(let i=children.length-1;i>=0;i--){
      const row=children[i];
      if(keep.has(row.id) && row.parentId)keep.add(row.parentId);
    }
    for(const row of rows){
      if(!keep.has(row.id)) continue;
      const branch:SessionBranch={row,branches:[],selected:false};
      byId.set(row.id,branch);
      if(row===root)visible.push(branch);
      else if(row.parentId)byId.get(row.parentId)?.branches.push(branch);
    }
  }
  const chosen=selectedId ? byId.get(selectedId)?.row : first;
  let active=chosen && byId.get(chosen.id);
  while(active && !active.selected){
    active.selected=true;
    active=active.row.parentId ? byId.get(active.row.parentId) : undefined;
  }
  return {visible,chosen};
}

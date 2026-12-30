import {useCallback,useEffect,useMemo,useState} from 'react';
import {localeTag,type BoardShelf,type Flow} from '@aflow/core';
import type {Api,ShelfCommand} from './api.ts';
import {getAppLocale,ui,useLanguage} from './i18n.ts';
import {projectNumber} from './sessions.ts';

export type ShelfView={shelf?:BoardShelf;edit:(command:ShelfCommand)=>Promise<string|undefined>;/** Why the projects could not be read. */error?:string};

/** The projects of this person. Boards that were deleted elsewhere simply do not show up. */
export function useShelf(api:Pick<Api,'shelf'|'editShelf'>,enabled:boolean):ShelfView{
  const locale=useLanguage();
  const [shelf,setShelf]=useState<BoardShelf>(),[error,setError]=useState('');
  useEffect(()=>{
    if(!enabled)return;
    let live=true;
    const refresh=()=>void api.shelf().then(next=>{if(live){setShelf(next);setError('');}}).catch((e:Error)=>{if(live)setError(e.message);});
    refresh();
    window.addEventListener('anthill-projects',refresh);window.addEventListener('focus',refresh);
    return ()=>{live=false;window.removeEventListener('anthill-projects',refresh);window.removeEventListener('focus',refresh);};
  },[api,enabled]);
  const edit=useCallback(async(command:ShelfCommand)=>{
    const {shelf:next,created}=await api.editShelf(command);
    setShelf(next);
    return created;
  },[api]);
  return useMemo(()=>({shelf:enabled?shelf:undefined,edit,error:projectError(error)}),[enabled,shelf,edit,error,locale]);
}

/** Boards by project in the order given, which is by last edit. taken are boards a connected folder already shows. */
export function shelve(flows:readonly Flow[],shelf:BoardShelf|undefined,taken:ReadonlySet<string>|ReadonlyMap<string,unknown>=new Set()){
  const boards=new Map((shelf?.projects??[]).map(p=>[p.id,[] as Flow[]])),loose:Flow[]=[],byId=new Map(flows.map(f=>[f.id,f]));
  for(const flow of flows){
    if(taken.has(flow.id))continue;
    (boards.get(shelf?.boards[flow.id]??'')??loose).push(flow);
  }
  return {boards,loose,pinned:(shelf?.pinned??[]).flatMap(id=>byId.get(id)??[])};
}

/** Map product diagnostics at display time. Unknown or already localized messages pass through. */
export function projectError(message:string){
  const limit=/^함께 옮길 보드는 (\d+)개까지 고를 수 있습니다\.$/.exec(message);
  if(limit)return ui('함께 옮길 보드는 {0}개까지 고를 수 있습니다.',projectNumber(Number(limit[1])));
  const field=/^(title|reason|result|next|source|id)은\(는\) (\d+)자 이하의 (문자열|비어 있지 않은 문자열)이어야 합니다\.$/.exec(message);
  if(field){
    const key=field[3]==='문자열'?'{0}은(는) {1}자 이하의 문자열이어야 합니다.':'{0}은(는) {1}자 이하의 비어 있지 않은 문자열이어야 합니다.';
    return ui(key,field[1],projectNumber(Number(field[2])));
  }
  const ids=/^(related|sessions)은\(는\) ID를 최대 (\d+)개 담은 배열이어야 합니다\.$/.exec(message);
  return ids?ui('{0}은(는) ID를 최대 {1}개 담은 배열이어야 합니다.',ids[1],projectNumber(Number(ids[2]))):ui(message);
}

/** When a board was last touched, short enough for a list. */
export function touched(at:string,now=new Date()){
  const time=new Date(at),day=(d:Date)=>new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime();
  if(Number.isNaN(time.getTime()))return '';
  const days=Math.round((day(now)-day(time))/86400000),minutes=Math.floor((now.getTime()-time.getTime())/60000);
  const locale=localeTag(getAppLocale());
  if(days<=0){
    if(minutes<1)return ui('방금');
    if(minutes<60)return new Intl.RelativeTimeFormat(locale).format(-minutes,'minute');
    return new Intl.DateTimeFormat(locale,{hour:'2-digit',minute:'2-digit',hourCycle:getAppLocale()==='ko'?'h23':undefined}).format(time);
  }
  // Korean says the day before yesterday in days here.
  if(days<7)return new Intl.RelativeTimeFormat(locale,{numeric:getAppLocale()==='ko'&&days>1?'always':'auto'}).format(-days,'day');
  const year=time.getFullYear()===now.getFullYear()?undefined:'numeric' as const;
  // Newer browsers write a Korean date with a year as "2025/11/2".
  if(getAppLocale()==='ko')return (year?time.getFullYear()+'. ':'')+(time.getMonth()+1)+'. '+time.getDate()+'.';
  return new Intl.DateTimeFormat(locale,{year,month:'numeric',day:'numeric'}).format(time);
}

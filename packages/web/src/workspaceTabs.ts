const allTabs = [
  { id: 'runs', label: '실행' }, { id: 'brain', label: 'AI' },
  { id: 'properties', label: '속성' }, { id: 'style', label: '모양' }, { id: 'threads', label: '주석' }, { id: 'chat', label:'채팅' },
] as const;
export type Tab = (typeof allTabs)[number]['id'];

export function workspaceTabs(requested:Tab,chat=false,editor=false){
  const tabs=allTabs.filter(({id})=>(id!=='chat'||chat)&&(!editor||id==='properties'||id==='style'||id==='threads'||id==='chat'));
  const tab:Tab=tabs.some(item=>item.id===requested)?requested:'properties';
  return {tabs,tab};
}

const kept='anthill.tab';
/** Which of the two places to start from. Whoever has not chosen yet starts where work gets done. */
export const firstTab=():Tab=>localStorage.getItem(kept)==='brain'?'brain':'runs';
/** Only a press counts. A tab that opened by itself says nothing about what somebody likes. */
export const keepTab=(tab:Tab)=>{if(tab==='brain'||tab==='runs')localStorage.setItem(kept,tab);};

export function waitingForBoard(canRead:boolean,data:unknown,error:string){
  return canRead&&!data&&!error;
}

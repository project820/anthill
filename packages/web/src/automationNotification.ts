type OpenMessage={data:MessageEvent['data'];ports:readonly Pick<MessagePort,'postMessage'|'close'>[]};
type OpenAutomation={inAutomation:boolean;unsaved:()=>boolean;show:(id:string)=>boolean;expand:(id:string)=>void};

export function unsavedAutomation(page:Pick<Document,'querySelector'>=document){
  return !!page.querySelector('.ah-main [data-unsaved]');
}

export function receiveAutomationOpen(event:OpenMessage,{inAutomation,unsaved,show,expand}:OpenAutomation){
  const port=event.ports[0],data=event.data;
  if(!port||data?.type!=='anthill-open')return;
  const id=typeof data.url==='string'&&data.url.match(/^\/\?automation=([a-z0-9_-]+)$/i)?.[1];
  let took=false;
  try{
    if(id&&data.url==='/?automation='+id){
      if(!inAutomation)took=show(id);
      else if(!unsaved()){expand(id);took=true;}
    }
  }finally{port.postMessage(took);port.close();}
}

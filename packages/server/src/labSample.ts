import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeNode, normalizeEdge, type FlowDoc } from '@aflow/core';
import { Editing } from './editing.ts';
import { EvidenceLog } from './evidence.ts';
import { Store } from './store.ts';

export function seedSample(store:Store,dataDir:string){
const fresh=!store.flows().length;
if(fresh)store.transaction(()=>{
  const time=new Date().toISOString();
  const save=(id:string,title:string,nodes:FlowDoc['nodes'],edges:FlowDoc['edges']=[])=>store.saveDoc({
    flow:{id,title,theme:'ocean',canvas:{grid:'dots'},mode:'concept',arrange:'free',layout:'LR',rev:0,created_at:time,updated_at:time},nodes,edges});
  const note=(id:string,title:string,x:number,y:number,body='')=>normalizeNode({id,title,body,x,y,pinned:true,kind:'draft',
    style:['price','other','build'].includes(id)?{shape:'document',fill:'#ffffff',border:'#005087',border_width:2,text:'#003254',bold:true}:
      ['order','test'].includes(id)?{shape:'hexagon',fill:'#003254',text:'#ffffff',bold:true}:
      {shape:'rounded',fill:'#ffffff',border:'#617789',border_width:1,text:'#294153',shadow:'none'} });
  save('blank','빈 개념 보드',[]);
  save('source','운송 기준',[
    normalizeNode({...note('carrier','납품 조건',0,0),kind:'group',collapsed:true}),
    normalizeNode({...note('terms','2026년 겨울',100,70),kind:'group',collapsed:true,group:'carrier'}),
    normalizeNode({...note('freight','운송비 포함',110,74,'견적에 운송비를 포함한다.'),group:'terms'})
  ]);
  save('release','배포 전 검사',[note('build','판본 A',0,0,'검사 대상 A'),note('test','배포 검사',310,0,'독립 검토 2명 필요')],
    [normalizeEdge({id:'check',source:'build',target:'test',relation:'의존',label:'검사 대상'})]);
  save('quote','납품 견적 비교',[
    note('price','A사 견적',0,0,'운송비 포함'),
    note('order','발주 결정',362,76,'두 견적의 납품 금액을 비교한다.\n<!-- anthill:source {"flowId":"source","nodeId":"freight","title":"운송비 포함","rev":0} -->'),
    note('other','B사 견적',0,156,'운송비 포함 · 1,050만 원'),
    note('memo','확인 메모',0,306,'납품일은 금요일이다.'),
    note('spare','포장비',362,306,'포장비 2만 원')
  ],[normalizeEdge({id:'basis',source:'price',target:'order',relation:'근거',label:'운송비',style:{color:'#985100',width:3},description:'견적에 따른 발주 조건'}),normalizeEdge({id:'compare',source:'other',target:'order',relation:'근거',style:{color:'#005087',width:2},label:'비교'})]);
  const projects=['구매 기획','물류 기준','개발 도구'].map((name,i)=>{
    const path=join(dataDir,name);
    mkdirSync(path,{recursive:true});
    for(const file of ['AGENTS.md','CLAUDE.md'])writeFileSync(join(path,file),'# 확인 절차\n\n1. `npm test`를 실행한다.\n');
    return {path,name,flow_id:['quote','source','release'][i],primary:false};
  });
  store.setSetting('projects',projects);
});
if(fresh){
  const editing=new Editing(store,Date.now,()=>{}),log=new EvidenceLog(store,editing,true);
  function event(id:string,target:string,kind:string,value='',reason='',extra={}){
    const rev=editing.doc(id).flow.rev,revision=store.setting(`lab:${id}` as const)?.revision??0;
    log.record(id,'가상 담당자',{target:{type:'node',id:target},rev,revision,kind,value,reason,...extra});
  }
  event('quote','order','approve','A사','운송비 포함 기준으로 A사가 50만 원 저렴했다.');
  event('release','test','check');
  event('release','test','request','','배포 검사 결과를 확인할까요?');
  editing.edit('source',[{op:'node.update',id:'freight',set:{title:'운송비 별도',body:'운송비 80만 원을 별도로 청구한다.'}}],'가상 물류팀');
  editing.edit('release',[{op:'node.update',id:'build',set:{title:'판본 B',body:'검사 대상 B'}}],'가상 개발팀');
  event('release','test','check');
  event('release','test','review','통과','',{reviewer:'검토자 1'});
  editing.edit('quote',[{op:'node.update',id:'price',set:{body:'운송비 별도 80만 원'}}],'가상 구매팀');
  for(const [value,session,scope] of [['Codex','1','본문'],['Claude','2','목록']]){
    event('quote','order','delivery',value,'',{session,scope});
    event('quote','order','comment',value,'',{session});
  }
  event('quote','order','rule');
}
}

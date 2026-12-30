import type {BrainGraph,BrainTurn} from '@aflow/core';
import {issueOwners} from './brainGraph.ts';
import {owningPart} from './brainModules.ts';
import {indexedSource} from './moduleIndex.ts';

function words(value:string){
  return value.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu)??[];
}

function affinity(terms:string[],heading:string,body:string){
  const phrase=terms.join('');
  if(!phrase)return 0;
  if(phrase===heading)return 12;
  if(phrase.length<2)return 0;
  if(heading.includes(phrase)||heading.length>=2&&phrase.includes(heading))return 8;
  if(body.includes(phrase))return 6;
  return terms.reduce((score,word)=>score+(word.length<2?0:heading.includes(word)?3:body.includes(word)?1:0),0);
}

export function clusterIndex(source:BrainTurn,graph:BrainGraph):{
  modules:ReturnType<typeof indexedSource>;moduleOwners:number[];partOwners:number[];related:number[][];
}{
  const {text}=source,parts=source.outline?.parts??[];
  const modules=indexedSource(text,parts);
  const steps=graph.steps.map(s=>({title:words(s.title),actor:words(s.actor)}));
  const all=steps.map((_,i)=>i);
  const issues=issueOwners(graph,parts);
  const refs=parts.map((_,p)=>all.filter(i=>graph.steps[i].parts.includes(p)));
  const related=steps.map(()=>[] as number[]);

  // 인용 위치가 유일하고 다른 파트와 겹치지 않을 때만 원문에 연결한다.
  const members=modules.map(()=>[] as number[]);
  const headings=parts.map(()=>[] as string[]);
  parts.forEach((part,p)=>{
    const start=text.indexOf(part.quote),end=start+part.quote.length;
    if(owningPart(text,parts,start,end)!==part)return;
    for(const m of modules){
      if(!text.slice(Math.max(start,m.start),Math.min(end,m.end)).trim())continue;
      members[m.index].push(p);
      if(m.label)headings[p].push(m.title);
    }
  });

  function choose(options:number[],title:string,detail:string,homes:number[]=[]){
    const heading=words(title).join(''),body=words(detail).join('');
    let best=-1,high=-1,tie=false;
    for(const i of options.length?options:all){
      const step=steps[i];
      const score=affinity(step.title,heading,body)+affinity(step.actor,heading,body)
        +homes.filter(home=>home===i).length*2;
      if(score>high){best=i;high=score;tie=false;}
      else if(score===high)tie=true;
    }
    // 명시적인 근거가 없으면 단어 일부만 겹치거나 동점인 경우 공통으로 남긴다.
    return !options.length&&(tie||high<6)?-1:best;
  }

  const partOwners=parts.map((part,p)=>{
    if(part.detached)return -1;
    const issue=issues.findIndex(row=>row.includes(part));
    if(issue>=0)return issue;
    return choose(refs[p],part.title,[part.quote,...headings[p]].join(' '));
  });
  const moduleOwners=modules.map(m=>{
    const indices=members[m.index];
    const homes=indices.map(p=>partOwners[p]).filter(i=>i>=0);
    const options=all.filter(i=>indices.some(p=>refs[p].includes(i))||homes.includes(i));
    // 긴 인용이 여러 표제를 덮으면 모듈별 단서로 소유 단계를 구분한다.
    const shared=indices.some(p=>headings[p].length>1);
    const owner=!shared&&homes.length&&homes.every(i=>i===homes[0])?homes[0]:
      choose(options,m.label?m.title:'',text.slice(m.start,m.end),homes);
    if(!options.length&&owner>=0)options.push(owner);
    for(const i of options)related[i].push(m.index);
    return owner;
  });
  return {modules,moduleOwners,partOwners,related};
}

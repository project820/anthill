import {ui} from './i18n.ts';
import type {MappedPart} from '@aflow/core';
import {sourceModules,type ModuleItem,type SourceModule} from './brainModules.ts';

export type Span={start:number;end:number;title:string};

// Preserve the original positions. A chip targets the value, not another line
// containing the same word. Never split URLs, paths, dates or ordinary prose.
export function optionsFor(text:string,item:Span){
  const line=text.slice(item.start,item.end);
  const colon=line.search(/[:：]/);
  if(colon<=0||colon>60||!/[ \t]+[\/／][ \t]+/u.test(line.slice(colon+1)))return;
  const title=line.slice(0,colon).trim().replace(/^[-*+•]\s+|^\d+[.)]\s+/u,'');
  const values:Span[]=[];
  const raw=line.slice(colon+1);
  let cursor=0;
  for(const section of raw.split(/[ \t]+[\/／][ \t]+/u)){
    const idx=raw.indexOf(section,cursor);
    cursor=idx+section.length;
    const value=section.trim();
    if(!value||value.length>60||value.includes('://'))return;
    const start=item.start+colon+1+idx+section.length-section.trimStart().length;
    values.push({title:value,start,end:start+value.length});
  }
  if(title&&values.length>=2)return {title,values};
}

export function flattenItems(items:ModuleItem[]):ModuleItem[]{
  return items.flatMap(i=>[i,...flattenItems(i.children)]);
}

export function indexedSource(text:string,parts:MappedPart[]){
  const modules=sourceModules(text,parts);
  // Every item remains addressable, including a heading with no body.
  return modules.map((m,index)=>{
    const flat=flattenItems(m.items);
    const heading=text.slice(m.start,m.items[0]?.start??m.end).match(/[^\s][^\r\n]*/);
    const title=m.syntheticTitle&&index===0&&modules.length>1?'구상 개요':m.title;
    const label=heading?{start:m.start+heading.index!,end:m.start+heading.index!+heading[0].length,title:m.title}:undefined;
    const marked=parts.filter(p=>p.mark!=='none'&&!p.detached&&p.quote&&text.indexOf(p.quote)>=m.start&&
      text.indexOf(p.quote)<m.end&&text.indexOf(p.quote)===text.lastIndexOf(p.quote));
    return {...m,title,flat,label,marked,index};
  });
}
export function moduleTitle(module: Pick<SourceModule, 'title' | 'syntheticTitle'>) {
  return module.syntheticTitle ? ui(module.title) : module.title;
}

export function matchingModules(modules:ReturnType<typeof indexedSource>,query:string){
  const normalized=(s:string)=>s.toLowerCase().normalize('NFC').replace(/\s+/g,'');
  const term=normalized(query);
  const find=(items:ModuleItem[]):ModuleItem[]=>items.flatMap(item=>{
    if(normalized(item.title).includes(term))return [item];
    const children=find(item.children);
    return children.length?[{...item,children}]:[];
  });
  return modules.flatMap(m=>{
    if(!term||normalized(m.title).includes(term)||normalized(moduleTitle(m)).includes(term))return [m];
    const items=find(m.items);
    return items.length?[{...m,items}]:[];
  });
}

import type {BrainTurn} from '@aflow/core';
import {owningPart} from './brainModules.ts';
export function restoreFocus(turns:BrainTurn[],question:BrainTurn){
  const focus=question.focus;
  if(!focus)return;
  const {start,end,turnId}=focus;
  const source=turns.find(t=>t.id===turnId);
  if(!source?.outline||source.outline.undone||source.status!=='done'||!Number.isInteger(start)||
    !Number.isInteger(end)||start<0||end>source.text.length||end<=start)return;
  const {text,outline:{parts}}=source;
  const nodeId=question.targetId;
  if(nodeId!==source.targetId&&owningPart(text,parts,start,end)?.nodeId!==nodeId)return;
  const modules=indexedSource(text,parts);
  const group=modules.find(m=>m.start<=start&&m.end>=end);
  if(!group)return;
  const item=group.flat.find(i=>i.start<=start&&i.end>=end);
  const field=item&&optionsFor(text,item);
  const value=field?.values.find(v=>v.start===start&&v.end===end);
  const title=value?[group.title,field!.title,value.title].join(' › '):
    item?group.title+' › '+(field?.title??item.title):group.title;
  return {turnId,start,end,nodeId,title};
}

/** Localize only the synthesized section prefix, preserving the selected source path. */
export function focusSourceCaption(turns: BrainTurn[], focus?: { turnId: string; start: number; end: number; title: string }) {
  if (!focus) return;
  const source = turns.find(t => t.id === focus.turnId);
  if (!source?.outline) return focus.title;
  const module = indexedSource(source.text, source.outline.parts).find(m => m.start <= focus.start && m.end >= focus.end);
  if (!module?.syntheticTitle) return focus.title;
  if (focus.title === module.title) return moduleTitle(module);
  if (focus.title.startsWith(module.title + ' › ')) return moduleTitle(module) + focus.title.slice(module.title.length);
  return focus.title;
}

import type {MappedPart} from '@aflow/core';

export type ModuleItem={title:string;start:number;end:number;children:ModuleItem[]};
export type SourceModule={title:string;syntheticTitle?:true;start:number;end:number;items:ModuleItem[]};

type Citation={part:MappedPart;start:number;end:number};

// 같은 문구의 어느 위치를 인용했는지 저장되지 않았으면 추정하지 않는다.
function citations(text:string,parts:MappedPart[]):Citation[]{
  const ranges:Citation[]=[];
  for(const part of parts){
    const {quote}=part;
    if(part.detached||!quote.trim())continue;
    const start=text.indexOf(quote);
    if(start<0||text.indexOf(quote,start+1)>=0)continue;
    ranges.push({part,start:start+quote.length-quote.trimStart().length,end:start+quote.trimEnd().length});
  }
  return ranges;
}

function owner(text:string,ranges:Citation[],start:number,end:number){
  const slice=text.slice(start,end);
  if(!slice.trim())return;
  start+=slice.length-slice.trimStart().length;
  end-=slice.length-slice.trimEnd().length;
  let found:MappedPart|undefined;
  for(const range of ranges){
    if(range.end<=start||end<=range.start)continue;
    if(found)return;
    // 인용이 선택한 줄 안에 있거나 선택한 줄이 긴 인용 안에 있어야 한다.
    if(!(range.start<=start&&end<=range.end)&&!(start<=range.start&&range.end<=end))return;
    found=range.part;
  }
  return found;
}

export function owningPart(text:string,parts:MappedPart[],start:number,end:number):MappedPart|undefined{
  if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end>text.length||start>=end)return;
  return owner(text,citations(text,parts),start,end);
}

const heading=/^(?:■\s*|#{1,6}\s+)(.+)$/u;
const marker=/^(?:[-*+]\s+|(?:[•·◦▪‣①-⑳]|\d+\)|\(\d+\)|\d+\.(?!\d))\s*)(?=\S)/u;

function lineItems(line:string,offset:number):ModuleItem[]{
  const title=line.trim();
  if(line.length<100||marker.test(title)){
    return [{title:title.replace(marker,''),start:offset,end:offset+line.length,children:[]}];
  }
  // Segmenter의 index도 원문 slice와 같은 UTF-16 단위다.
  const items:ModuleItem[]=[];
  for(const {index,segment} of new Intl.Segmenter('ko',{granularity:'sentence'}).segment(line)){
    if(!segment.trim())continue;
    items.push({title:segment.trim(),start:offset+index,end:offset+index+segment.length,children:[]});
  }
  return items;
}

export function sourceModules(text:string,parts:MappedPart[]):SourceModule[]{
  const modules:SourceModule[]=[];
  const ranges=citations(text,parts);
  const stack:{indent:number;item:ModuleItem}[]=[];
  let current:SourceModule|undefined;
  let active:MappedPart|undefined;
  let explicit=false;

  function begin(title:string,start:number,syntheticTitle?:true){
    if(current)current.end=start;
    current={title,...syntheticTitle&&{syntheticTitle},start:current?start:0,end:text.length,items:[]};
    modules.push(current);
    stack.length=0;
  }

  // 헤딩과 빈 줄은 섹션 범위에 포함한다. 부모 항목의 선택 범위는 자기 줄뿐이다.
  for(const match of text.matchAll(/[^\r\n]+/g)){
    const line=match[0],trimmed=line.trim();
    if(!trimmed)continue;
    const header=heading.exec(trimmed);
    if(header){
      explicit=true;
      begin(trimmed.startsWith('#')?header[1].replace(/\s+#+$/u,''):header[1],match.index);
      continue;
    }
    const indent=line.match(/^\s*/u)![0].replace(/\t/g,'    ').length;
    for(const item of lineItems(line,match.index)){
      while(stack.length&&stack.at(-1)!.indent>=indent)stack.pop();
      const parent=stack.at(-1)?.item;
      if(!explicit&&!parent){
        const part=owner(text,ranges,item.start,item.end);
        if(!current||active!==part){
          active=part;
          begin(part?.title||'원문',item.start,part?.title?undefined:true);
        }
      }
      (parent?.children??current!.items).push(item);
      stack.push({indent,item});
    }
  }
  return modules;
}

/** @jsxRuntime automatic */
import {useMemo,type ReactNode} from 'react';
import {isNumeric} from '@aflow/core';
import {blocksOf,flowSvg,piecesOf,type FlowPart} from './rich.ts';
export {blocksOf} from './rich.ts';

const inline=(text:string):ReactNode[]=>piecesOf(text).map((p,i)=>p.kind==='link'?<a key={i} href={p.href} target="_blank" rel="noopener noreferrer">{p.text}</a>:
  p.kind==='bold'?<b key={i}>{p.text}</b>:p.kind==='code'?<code key={i}>{p.text}</code>:p.text);
function Flow({part}:{part:FlowPart}){
  const svg=useMemo(()=>flowSvg(part),[part]);
  return <div className="said-flow" dangerouslySetInnerHTML={{__html:svg}}/>;
}
/** What an agent or a person said, made easy to read. */
export function Said({text}:{text:string}){
  const blocks=useMemo(()=>blocksOf(text),[text]);
  return <>{blocks.map((b,i)=>{
    if(b.kind==='table'){
      const [head,...rows]=b.rows,right=(k:number)=>(b.right?.[k]??(k>0&&rows.length>0&&rows.every(row=>isNumeric(row[k]??''))))||undefined;
      return <div key={i} className="said-table"><table><thead><tr>{head.map((c,k)=><th key={k} data-right={right(k)}>{inline(c)}</th>)}</tr></thead>
        <tbody>{rows.map((row,r)=><tr key={r}>{row.map((c,k)=><td key={k} data-right={right(k)}>{inline(c)}</td>)}</tr>)}</tbody></table></div>;
    }
    if(b.kind==='flow')return <Flow key={i} part={b}/>;
    if(b.kind==='code')return <pre key={i} className="said-code">{b.text}</pre>;
    if(b.kind==='head')return <p key={i} className="said-head" role="heading" aria-level={4}>{inline(b.text)}</p>;
    if(b.kind==='item'){const box=/^\[( |x)\]\s*/i.exec(b.text);return <p key={i} className="said-item"><span>{box?(box[1]===' '?'☐':'☑'):b.mark}</span><span>{inline(b.text.slice(box?.[0].length??0))}</span></p>;}
    return <p key={i}>{inline(b.text)}</p>;
  })}</>;
}

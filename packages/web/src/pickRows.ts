import {MOST_OPTIONS,type PickControl,type PickOption} from '@aflow/core';

/** One line of the list. made: the option it was read from, kept to the letter while the line stays as it is. */
export type PickRow={key:number;line:string;made?:PickOption;/** Its place among the saved options. */from?:number};
export const lineOf=(o:PickOption)=>o.name+(o.text?': '+o.text:'');
export function readLine(line:string):PickOption|undefined{
  const l=line.trim();
  if(!l)return;
  const at=l.search(/[:：]\s/);
  return at>0?{name:l.slice(0,at).trim(),text:l.slice(at+1).trim()}:{name:l};
}
let next=0;
export const newRow=(line=''):PickRow=>({key:next++,line});
/** There is always one empty line to go on with, until the list is full. */
export const openEnd=(rows:PickRow[])=>rows.length<MOST_OPTIONS&&rows.at(-1)?.line.trim()!==''?[...rows,newRow()]:rows;
/** The lines for a control. Lines that were there keep their key, so the one being written in keeps the focus. */
export const rowsOf=(c:PickControl,old:PickRow[]=[])=>openEnd(c.options.map((made,from)=>({key:old[from]?.key??next++,line:lineOf(made),made,from})));
/**
 * What the lines say, and what stays picked. An option keeps its pick when it is renamed. Options someone else added in the
 * meantime are kept at the end, and ones they took away stay away unless the line was changed here. Nothing when there is
 * not a single line left.
 */
export function readRows(c:PickControl,rows:readonly PickRow[],base:readonly PickOption[]):{options:PickOption[];picked:number[];places:Map<number,number>}|undefined{
  const same=c.options.length===base.length&&c.options.every((o,i)=>lineOf(o)===lineOf(base[i])),names=new Set(c.picked.map(i=>c.options[i]?.name));
  const options:PickOption[]=[],picked:number[]=[],places=new Map<number,number>();
  for(const row of rows){
    const option=row.made&&lineOf(row.made)===row.line?row.made:readLine(row.line);
    if(!option||options.length>=MOST_OPTIONS)continue;
    if(!same&&option===row.made&&!c.options.some(o=>lineOf(o)===row.line))continue;
    if(row.from!==undefined&&(same?c.picked.includes(row.from):names.has(base[row.from]?.name)))picked.push(options.length);
    places.set(row.key,options.length);
    options.push(option);
  }
  if(!same)for(const [i,o] of c.options.entries())if(options.length<MOST_OPTIONS&&!base.some(b=>lineOf(b)===lineOf(o))&&!options.some(b=>lineOf(b)===lineOf(o))){if(c.picked.includes(i))picked.push(options.length);options.push(o);}
  if(!options.length)return;
  return {options,picked:c.many?picked:picked.slice(0,1),places};
}

/** @jsxRuntime automatic */
import {useContext,useEffect,useRef,useState,type DragEvent,type ReactNode} from 'react';
import {fileReadNote,MOST_NODE_FILES,isPictureFile,newId,sizeText,type FileRef,type FlowDoc,type FlowNode,type Op} from '@aflow/core';
import type {Api} from './api.ts';
import {Icon} from './icons.tsx';
import {getAppLocale,ui} from './i18n.ts';
import {NodeEditing} from './NodeInput.tsx';
import {saveBlob} from './saveSheet.ts';
import {setWork,workOf} from './work.ts';

/** What was dropped or picked, on its way to the board. node: onto this one. Otherwise a new one, at the point or in the middle. */
export type FilesBrought={files:File[];node?:string;point?:{x:number;y:number}};
const heard='anthill-files';
export const bringFiles=(detail:FilesBrought)=>{if(detail.files.length)window.dispatchEvent(new CustomEvent(heard,{detail}));};
export function useBroughtFiles(take:(brought:FilesBrought)=>void){
  const latest=useRef(take);latest.current=take;
  useEffect(()=>{const hear=(e:Event)=>latest.current((e as CustomEvent<FilesBrought>).detail);window.addEventListener(heard,hear);return ()=>window.removeEventListener(heard,hear);},[]);
}
export const hasFiles=(data?:DataTransfer|null)=>!!data&&[...data.types].includes('Files');
/** Everything in a drop. A folder brings the files in it, without what only the computer uses. */
export async function filesOf(data:DataTransfer):Promise<File[]>{
  const entries=[...data.items].flatMap(item=>item.kind==='file'?[item.webkitGetAsEntry?.()??item.getAsFile()]:[]),out:File[]=[];
  const walk=async(entry:FileSystemEntry|File|null):Promise<void>=>{
    if(!entry||out.length>=MOST_NODE_FILES)return;
    if(entry instanceof File){out.push(entry);return;}
    if(entry.isFile){out.push(await new Promise<File>((done,fail)=>(entry as FileSystemFileEntry).file(done,fail)));return;}
    if(/^\.|^(?:node_modules|dist|build)$/.test(entry.name))return;
    const reader=(entry as FileSystemDirectoryEntry).createReader();
    for(;;){const some=await new Promise<FileSystemEntry[]>((done,fail)=>reader.readEntries(done,fail));if(!some.length)break;for(const one of some)if(!one.name.startsWith('.'))await walk(one);}
  };
  for(const entry of entries)await walk(entry);
  return out;
}
/** Sends files to this board's server. What it could not take is named. */
export async function sendFiles(api:Api,flow:string,files:File[],tell?:(at:number,of:number)=>void):Promise<{refs:FileRef[];wrong:string[]}>{
  const refs:FileRef[]=[],wrong:string[]=[];
  for(const [i,file] of files.slice(0,MOST_NODE_FILES).entries()){
    tell?.(i+1,Math.min(files.length,MOST_NODE_FILES));
    try{refs.push((await api.sendFile(flow,file)).file);}catch(e){wrong.push(file.name+': '+ui((e as Error).message));}
  }
  if(files.length>MOST_NODE_FILES)wrong.push(ui('한 번에 {0}개까지 넣을 수 있어 나머지는 뺐습니다.',MOST_NODE_FILES));
  return {refs,wrong};
}
/** Puts files on a node. A thought that is given one becomes something the user handed in. */
export function attachOps(doc:FlowDoc,node:FlowNode,refs:FileRef[]):Op[]{
  const had=node.files??[],files=[...had,...refs.filter(r=>!had.some(h=>h.id===r.id))].slice(0,MOST_NODE_FILES),work=workOf(node);
  return [...(work==='draft'||work==='note'?setWork(doc,node.id,'write'):[]),{op:'node.update',id:node.id,set:{files}}];
}
export const takesFiles=(node?:FlowNode)=>!!node&&['draft','note','write','agent','decision'].includes(workOf(node))&&!node.part;
const stem=(name:string)=>name.replace(/\.[^.]{1,8}$/,'').slice(0,40)||name;
export const fileNode=(refs:FileRef[]):Partial<FlowNode>=>({id:newId('n'),kind:'note',answer:'',title:refs.length===1?stem(refs[0].name):ui('파일 {0}개',refs.length),files:refs});

// ---------------- pictures of files ----------------
const addresses=new Map<string,string>(),coming=new Map<string,Promise<string|undefined>>();
/** An address for what a file looks like, kept while the window is open. */
export function useLook(api:Api|undefined,flow:string,file?:FileRef){
  const key=file&&(file.reads==='picture'||file.reads==='both')?file.id:'',[,tell]=useState(0);
  useEffect(()=>{
    if(!key||!api||!file||addresses.has(key))return;
    let gone=false;
    const next=coming.get(key)??api.file(flow,file,true).then(blob=>{const url=URL.createObjectURL(blob);addresses.set(key,url);return url;},()=>undefined).finally(()=>coming.delete(key));
    coming.set(key,next);void next.then(()=>{if(!gone)tell(n=>n+1);});
    return ()=>{gone=true;};
  },[key,api,flow]);
  return key?addresses.get(key):undefined;
}
const ending=(name:string)=>/\.([^.]{1,5})$/.exec(name)?.[1].toUpperCase()??ui('파일');
function Look({api,flow,file}:{api?:Api;flow:string;file:FileRef}){
  const src=useLook(api,flow,file);
  return src?<img src={src} alt="" draggable={false}/>:<i>{ending(file.name)}</i>;
}
/** On the node: what is in it, small. */
export function NodeFiles({files}:{files:FileRef[]}){
  const given=useContext(NodeEditing),pictures=files.some(f=>isPictureFile(f)),shown=files.slice(0,pictures?4:1),flow=given?.doc.flow.id??'';
  return <span className="node-files" data-pictures={pictures||undefined} data-one={files.length===1||undefined} title={files.map(f=>f.name).join('\n')}>
    {shown.map(f=><span key={f.id} data-lost={f.reads==='none'||undefined}><Look api={given?.api} flow={flow} file={f}/>{!pictures&&<b>{f.name}</b>}</span>)}
    {files.length>shown.length&&<em>+{files.length-shown.length}</em>}</span>;
}

/** A button that asks for files, and a place to let them fall. */
export function FileDrop({label,take,children,busy}:{label:string;take:(files:File[])=>void;children?:ReactNode;busy?:string}){
  const input=useRef<HTMLInputElement>(null),[over,setOver]=useState(false);
  const on=(e:DragEvent)=>{if(!hasFiles(e.dataTransfer))return;e.preventDefault();e.stopPropagation();setOver(true);};
  return <div className="file-drop" data-over={over||undefined} onDragEnter={on} onDragOver={on} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setOver(false);}}
    onDrop={e=>{if(!hasFiles(e.dataTransfer))return;e.preventDefault();e.stopPropagation();setOver(false);void filesOf(e.dataTransfer).then(take);}}>
    {children}
    <input ref={input} type="file" multiple hidden onChange={e=>{const list=[...e.target.files??[]];e.target.value='';if(list.length)take(list);}}/>
    <button type="button" className="file-add" disabled={!!busy} onClick={()=>input.current?.click()}><Icon name="clip" size={13}/>{busy||label}</button>
  </div>;
}

/** The file reader stores its notices with the file. Translate their presentation when it is opened. */
const fileNote = (note:string) => fileReadNote(getAppLocale(), note);

/** The files of a node, in the panel and under the node. */
export function FileFields({doc,node,edit,api,label}:{doc:FlowDoc;node:FlowNode;edit:(ops:Op[])=>boolean;api?:Api;label?:string}){
  const files=node.files??[],[busy,setBusy]=useState<[number,number]|true>(),[wrong,setWrong]=useState<string[]>([]),now=useRef({doc,node,edit});now.current={doc,node,edit};
  if(!api)return null;
  async function take(list:File[]){
    setWrong([]);setBusy(true);
    const {refs,wrong}=await sendFiles(api!,doc.flow.id,list,(at,of)=>setBusy([at,of]));
    setBusy(undefined);setWrong(wrong);
    const {doc:d,node:n,edit:e}=now.current;
    if(refs.length)e(attachOps(d,n,refs));
  }
  const paste=(e:React.ClipboardEvent)=>{const list=[...e.clipboardData.files];if(!list.length)return;e.preventDefault();e.stopPropagation();void take(list);};
  return <div className="field file-field" onPaste={paste}>
    <FileDrop label={label??ui('파일 붙이기')} take={list=>void take(list)} busy={busy===true?ui('올리는 중'):busy?ui('올리는 중 {0} / {1}',...busy):undefined}>
      {files.length>0&&<ul>{files.map(f=><li key={f.id}><span className="file-look"><Look api={api} flow={doc.flow.id} file={f}/></span>
        <span><button type="button" className="file-name" title={ui('내려받기')} onClick={()=>void api.file(doc.flow.id,f).then(blob=>saveBlob(f.name,blob),()=>setWrong([ui('파일을 불러오지 못했습니다.')]))}>{f.name}</button><small data-lost={f.reads==='none'||undefined}>{f.note?fileNote(f.note):sizeText(f.size)}</small></span>
        <button type="button" className="icon-button" aria-label={ui('{0} 빼기',f.name)} title={ui('빼기')} onClick={()=>edit([{op:'node.update',id:node.id,set:{files:files.length>1?files.filter(x=>x!==f):null}} as Op])}><Icon name="close" size={12}/></button></li>)}</ul>}
    </FileDrop>
    {wrong.map(w=><p key={w} className="field-error" role="alert">{w}</p>)}
  </div>;
}

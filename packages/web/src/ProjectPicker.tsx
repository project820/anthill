import { ui, useLanguage } from './i18n.ts';
import {useEffect,useMemo,useRef,useState} from 'react';
import {SERVER} from '@aflow/core';
import type {Api,ProjectCandidate} from './api.ts';
import type {Project} from './Projects.tsx';
import {Icon} from './icons.tsx';
import {projectNumber} from './sessions.ts';
import {projectError} from './shelf.ts';
import {MachineSelect,useMachines} from './machines.tsx';
import {machineError} from './machineText.ts';

type Filter='all'|'codex'|'claude';
const sources={codex:'Codex',claude:'Claude Code'};
const filters:Filter[]=['all','codex','claude'];
const key=(text:string)=>text.normalize('NFC').toLowerCase();
function displayPath(path:string){
  return path.normalize('NFC').replace(/^\/Users\/[^/]+\//,'~/');
}

type MachineCatalog={machine:string;rows:ProjectCandidate[]};
/** Merge only the catalog and connected projects of the selected Mac. */
export function projectCandidates(projects:Project[],machine:string,catalog?:MachineCatalog){
  const linked=new Set<string>();
  const rows=new Map(catalog?.machine===machine?catalog.rows.map(candidate=>[candidate.path,candidate]):[]);
  for(const project of projects){
    if((project.machine?.id??SERVER)!==machine)continue;
    linked.add(project.path);
    if(!rows.has(project.path)){
      const name=project.name||project.path.split('/').filter(Boolean).at(-1)||project.path;
      rows.set(project.path,{path:project.path,name,sources:[],recent:0,worktree:false});
    }
  }
  return {candidates:[...rows.values()],linked};
}

export function ProjectPicker({api,projects,attach,connect,close}:{
  api:Api;projects:Project[];attach?:string;
  connect:(path:string,name:string,machine:string)=>Promise<void>;close:()=>void;
}){
  useLanguage();
  const dialog=useRef<HTMLDialogElement>(null);
  const search=useRef<HTMLInputElement>(null);
  const options=useRef<HTMLDivElement>(null);
  const [filter,setFilter]=useState<Filter>('all');
  const [term,setTerm]=useState('');
  const [list,setList]=useState<MachineCatalog>();
  const [chosen,setChosen]=useState(SERVER);
  const {reply}=useMachines(),machines=reply?.machines;
  const selected=machines?.find(machine=>machine.id===chosen);
  const machine=selected?.id??SERVER,offline=selected?.online===false;
  const [worktrees,setWorktrees]=useState(false);
  const [busy,setBusy]=useState('');
  const [loading,setLoading]=useState(true);
  const [warnings,setWarnings]=useState<string[]>([]);
  const [error,setError]=useState('');
  const [reload,refresh]=useState(0);
  const locked=useRef(false);
  useEffect(()=>{if(options.current)options.current.scrollTop=0;},[filter,term,machine]);
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();search.current?.focus();
    return ()=>el.close();
  },[]);
  useEffect(()=>{
    let live=true;
    setLoading(true);setError('');setWarnings([]);
    api.catalog(machine).then(result=>{
      if(!live)return;
      setList({machine,rows:result.candidates});
      setWarnings(result.warnings);
    }).catch(err=>{if(live)setError(err.message);}).finally(()=>{if(live)setLoading(false);});
    return ()=>{live=false;};
  },[api,machine,offline,reload]);
  const {candidates,linked}=useMemo(()=>projectCandidates(projects,machine,list),[projects,machine,list]);
  const q=key(term.trim());
  const matches=candidates.filter(c=>(filter==='all'||c.sources.includes(filter)) &&
    (!q || key(c.name+' '+displayPath(c.path)).includes(q)));
  const visible=matches.filter(c=>!c.worktree || worktrees || q || linked.has(c.path));
  const hidden=matches.length-visible.length;
  const canToggle=!q && matches.some(c=>c.worktree && !linked.has(c.path));
  async function choose(candidate?:ProjectCandidate){
    if (locked.current||offline)return;
    locked.current=true;setBusy(candidate?.path??'folder');setError('');
    try{
      const path=candidate?.path ?? (await api.chooseFolder(machine)).path;
      if(!path) return;
      await connect(path,candidate?.name || path.split('/').filter(Boolean).at(-1) || ui('프로젝트'),machine);
      close();
    }catch(e){setError((e as Error).message);}
    finally{locked.current=false;setBusy('');}
  }
  return <dialog ref={dialog} className="project-picker" aria-labelledby="connect-title" onCancel={e=>{e.preventDefault();if(!locked.current)close();}}>
    <header>
      <div><h2 id="connect-title">{attach?ui("보드 옮기기"):ui("Mac 폴더 연결")}</h2>
        <p>{attach?ui('‘{0}’을 넣을 프로젝트를 고르세요.',attach):ui("작업한 프로젝트를 선택하세요. 새 폴더는 기본 보드가 함께 만들어집니다.")}</p>
      </div>
      <button type="button" className="icon-button" aria-label={ui("프로젝트 선택 닫기")} disabled={!!busy} onClick={close}><Icon name="close"/></button>
    </header>
    <div className="picker-tools">
      <MachineSelect label={ui('폴더가 있는 Mac')} machines={machines} value={machine} disabled={!!busy} change={id=>{setChosen(id);setList(undefined);setWarnings([]);setError('');setLoading(true);}}/>
      <input type="search" ref={search} aria-label={ui("프로젝트 검색")} placeholder={ui("프로젝트 이름 또는 폴더 검색")} value={term} onChange={e=>setTerm(e.target.value)}/>
      <div className="picker-tabs" role="group" aria-label={ui("등록한 앱")}>
        {filters.map(f=><button type="button" key={f} aria-pressed={filter===f} onClick={()=>setFilter(f)}>{f==='all'?ui("전체"):sources[f]}</button>)}
        <span role="status">{loading?ui("찾는 중…"):ui('{0}개 프로젝트',projectNumber(visible.length))}</span>
        <button type="button" className="icon-button" title={ui("목록 새로고침")} aria-label={ui("목록 새로고침")} disabled={loading||!!busy} onClick={()=>refresh(n=>n+1)}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M13 6a5.3 5.3 0 1 0 .1 4M13 2v4H9"/></svg>
        </button>
      </div>
    </div>
    {warnings.length>0 && <p className="picker-warning">{warnings.map(message=>ui(message)).join(' ')}</p>}
    {error && <p role="alert" className="field-error">{machineError(projectError(error))}</p>}
    <div className="picker-options" ref={options}>
      {!loading && !visible.length && <p className="picker-empty">{q?ui("일치하는 프로젝트가 없습니다."):ui("표시할 프로젝트가 없습니다.")}</p>}
      {visible.map(c=>{
        const connected=linked.has(c.path);
        const action=attach?'옮기기':connected?'열기':'연결';
        return <button type="button" key={c.path} title={c.path} className="picker-option" disabled={!!busy||offline||loading}
          onClick={()=>void choose(c)}>
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 16V4a1 1 0 0 1 1-1h5l2 2h7a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1Z"/><path d="M2 8h16"/>
          </svg>
          <span className="picker-title"><strong>{c.name}</strong>
            <small dir="rtl"><bdi>{displayPath(c.path)}</bdi></small></span>
          <span className="picker-source">{c.sources.map(h=><span key={h}>{sources[h]}</span>)}{c.worktree && <span>{ui("워크트리")}</span>}</span>
          <span className={'picker-action'+(connected?' linked':'')}>{busy===c.path?ui('연결 중'):ui(action)}</span>
        </button>;
      })}
    </div>
    <footer>
      <div className="picker-foot-actions">
        <button type="button" disabled={!!busy||offline} onClick={()=>void choose()}><Icon name="plus"/>{busy==='folder'?ui("폴더 선택 중…"):ui("다른 폴더 선택")}</button>
        {canToggle && <button type="button" className="link-button" onClick={()=>setWorktrees(!worktrees)}>{worktrees?ui("워크트리 접기"):ui('워크트리 {0}개 보기',projectNumber(hidden))}</button>}
      </div>
      <p>{ui("연결한 보드를 실행하면 AI가 이 폴더의 파일을 읽고, 허락한 명령도 이 폴더에서 실행됩니다.")}</p>
      <p>{ui("폴더와 하위 폴더의 활동 시각과 종류를 폴더가 있는 Mac에 기록합니다.")}</p>
    </footer>
  </dialog>;
}

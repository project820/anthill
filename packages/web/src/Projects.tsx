/// <reference types="vite/client" />
import { ui, useLanguage } from './i18n.ts';
import {groupBoards} from './boardNavigation.ts';
import { useId, useMemo, useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import {SERVER,type BoardShelf,type Flow,type RecapEntry} from '@aflow/core';
import type { Api,ShelfCommand } from './api.ts';
import {shelve,touched,projectError,type ShelfView} from './shelf.ts';
import {anchorPanel,useAnchoredPanel} from './popover.ts';
import {activityName,projectNumber,projectStamp,sessionGroups,distinctLabels,type SessionRow} from './sessions.ts';
import {ProjectPicker} from './ProjectPicker.tsx';
import { Icon } from './icons.tsx';
import { itemTitle } from './labels.ts';
import {ChooseBoards} from './ChooseBoards.tsx';
import {BOARD_DRAG,draggedBoard,endBoardDrag,startBoardDrag} from './boardLinkDrag.ts';
import {quotedBoardCount} from './boardLinks.ts';
import {useMachines} from './machines.tsx';
import {machineError} from './machineText.ts';
import {keeperOf,placeOf,runsAt,type Place} from './places.ts';
import {PlaceIcon,RunsAt,placeTitle} from './BoardPlace.tsx';

export type HistoryNavigation = {
  path?:string; session?:string;
  archive?:boolean;
  show:(project:Project,session?:string,archive?:boolean)=>void;
  update:(projects:Project[])=>void;
  ready:()=>boolean;
  open:(projects:Project[],flow:Flow)=>void;
};
export type Project = {
  name?:string;recap:RecapEntry[];
  path:string; links:{flow_id:string; primary:boolean}[];
  activity:SessionRow[];
  machine?:{id:string;name:string;online:boolean};
};
const basename=(path:string)=>path.split('/').at(-1) || path;

function Sessions({project,history,disabled}:{project:Project;history:HistoryNavigation;disabled:boolean}) {
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    const timer=setInterval(()=>setNow(Date.now()),30000);
    return ()=>clearInterval(timer);
  },[]);
  const labelFor=distinctLabels(project.activity);
  const choice=(row:SessionRow)=>{
    const title=labelFor(row);
    return <button type="button" key={row.id} className="session-choice" title={title} disabled={disabled}
      aria-pressed={!history.archive && history.path===project.path && history.session===row.id} onClick={()=>history.show(project,row.id)}>
      <span>{title}</span>
      <small>{activityName(row.event)} · {projectStamp(row.at)}</small>
    </button>;
  };
  return <div className="project-sessions">
    {(['codex','claude'] as const).map(h=>{
      const rows=project.activity.filter(r=>r.harness===h);
      const groups=sessionGroups(rows);
      const recent=rows.some(row=>row.status==='active' && now-Date.parse(row.at)<120000);
      return <details key={h}>
        <summary><span>{h==='codex'?'Codex':'Claude Code'}</span>
          <small className={recent?'recent':''}>{recent?ui('최근 · {0}',ui('대화 {0}',projectNumber(groups.length))):ui('대화 {0}',projectNumber(groups.length))}</small>
        </summary>
        {!groups.length && <p>{ui("감지된 활동이 없습니다.")}</p>}
        {groups.map(({root,children})=><div key={root.id} className="session-family">
          {choice(root)}
          {!!children.length && <details open={children.some(r=>r.id===history.session)}>
            <summary>{ui('하위 작업 {0}개',projectNumber(children.length))}</summary>{children.map(choice)}
          </details>}
        </div>)}
      </details>;
    })}
  </div>;
}

/** Lists stay short. Whatever is further down is one press or a search away. */
const SHORT=30;
type RowMenu={shelf?:BoardShelf;edit:(command:ShelfCommand)=>void;ask:(flow:string)=>void;/** Asks first, then throws the board away. */remove?:(flow:Flow)=>void};

/** One board in the list, with what can be done to it. It can also be dragged onto a project, or onto the canvas to link it. */
export function BoardRow({flow,current,pick,badge,menu,disabled,place,named}:{flow:Flow;current:boolean;pick:(id:string)=>void;badge?:string;menu?:RowMenu;disabled?:boolean;
  /** Where it runs, when there is more than one computer. */place?:Place;/** Says so in words too. */named?:boolean;}){
  const id=useId(),trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null),[open,setOpen]=useState(false);
  useAnchoredPanel(open,trigger,panel,220);
  const shelf=menu?.shelf,pinned=!!shelf?.pinned.includes(flow.id),home=shelf?.boards[flow.id];
  const act=(command:ShelfCommand)=>{panel.current?.hidePopover();menu!.edit(command);};
  return <li className="board-row">
    <button type="button" aria-current={current?'page':undefined} title={itemTitle(flow.title)+(place?'\n'+placeTitle(place):'')} onClick={()=>pick(flow.id)} draggable
      onDragStart={e=>startBoardDrag(e,flow)} onDragEnd={endBoardDrag}>
      <span className="flow-file">{place?<PlaceIcon place={place} label={named?undefined:placeTitle(place)}/>:<Icon name="flow"/>}</span>
      <span className="board-row-label">{itemTitle(flow.title)}{place&&named&&<RunsAt place={place}/>}</span>
      {badge?<small className="flow-kind">{badge}</small>:<small className="board-time">{touched(flow.updated_at)}</small>}
    </button>
    {menu&&(shelf||menu.remove)&&<><button type="button" ref={trigger} className="icon-button board-more" aria-label={ui('‘{0}’ 정리',itemTitle(flow.title))} aria-haspopup="menu" aria-expanded={open} popoverTarget={id} disabled={disabled}><Icon name="dots"/></button>
      <div ref={panel} id={id} popover="auto" className="row-menu" role={open?'menu':undefined} onBeforeToggle={e=>{if(e.newState==='open')anchorPanel(trigger.current,panel.current,220);}} onToggle={e=>setOpen(e.newState==='open')}>
        {open&&shelf&&<>
          <button type="button" role="menuitem" onClick={()=>act({action:'pin',flow_id:flow.id,pinned:!pinned})}><Icon name="pin"/>{pinned?ui("고정 풀기"):ui("위에 고정")}</button>
          <h3>{ui("프로젝트")}</h3>
          <div className="row-menu-list">{shelf.projects.map(p=><button type="button" role="menuitemradio" aria-checked={home===p.id} key={p.id} onClick={()=>act({action:'move',flow_ids:[flow.id],project_id:home===p.id?null:p.id})}>
            <Icon name={home===p.id?'check':'folder'}/>{p.name}</button>)}</div>
          <button type="button" role="menuitem" onClick={()=>{panel.current?.hidePopover();menu!.ask(flow.id);}}><Icon name="plus"/>{ui("새 프로젝트에 넣기")}</button>
          {home&&<button type="button" role="menuitem" onClick={()=>act({action:'move',flow_ids:[flow.id],project_id:null})}><Icon name="close"/>{ui("프로젝트에서 빼기")}</button>}
        </>}
        {open&&menu.remove&&<button type="button" role="menuitem" className="row-delete" onClick={()=>{panel.current?.hidePopover();menu.remove!(flow);}}><Icon name="trash"/>{ui("보드 삭제")}</button>}
      </div></>}
  </li>;
}

/** Says what goes with the board. The safe way out has the focus. */
export function DeleteBoard({flow,api,remove,close}:{flow:Flow;api:Pick<Api,'boardLinks'>;remove:(id:string)=>Promise<void>;close:()=>void}){
  useLanguage();
  const keeper=keeperOf(useMachines().reply);
  const [linked,setLinked]=useState<number|null>(null),[linkError,setLinkError]=useState(false);
  // The count is transitive. A failed lookup is disclosed and does not block deletion.
  useEffect(()=>{
    let live=true;
    setLinked(null);setLinkError(false);
    void api.boardLinks(flow.id).then(reply=>{if(live)setLinked(quotedBoardCount(reply));}).catch(()=>{if(live){setLinked(0);setLinkError(true);}});
    return ()=>{live=false;};
  },[api,flow.id]);
  return <DeleteDialog title={ui('‘{0}’ 보드를 삭제할까요?',itemTitle(flow.title))} waiting={linked===null} remove={()=>remove(flow.id)} close={close}>
    <p>{ui("노드와 선, 주석과 채팅, 실행 기록과 결과가 함께 지워지고, 진행 중인 실행은 멈춥니다. 되돌릴 수 없습니다. 붙인 파일의 사본은 {0}의 Anthill 자료 폴더에 남습니다.",keeper?.name??ui('보드를 보관하는 컴퓨터'))}</p>
    <div role="status">{linked===null?<p>{ui("이 보드를 링크한 다른 보드를 확인하고 있습니다.")}</p>:linkError?<p>{ui("링크한 보드 수를 확인하지 못했습니다. 그래도 삭제할 수 있습니다.")}</p>:linked>0&&<p>{linked===1?ui('이 보드를 링크한 다른 보드 1개에서는 그 자리가 비게 됩니다.'):ui('이 보드를 링크한 다른 보드 {0}개에서는 그 자리가 비게 됩니다.',projectNumber(linked))}</p>}</div>
  </DeleteDialog>;
}

export function DeleteDialog({title,children,waiting,remove,close}:{
  title:string;children:ReactNode;waiting?:boolean;remove:()=>Promise<void>;close:()=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  useLayoutEffect(()=>{
    const el=dialog.current!,before=document.activeElement;
    el.showModal();
    return ()=>{el.close();if(before instanceof HTMLElement)before.focus({preventScroll:true});};
  },[]);
  return <dialog ref={dialog} className="delete-board" aria-labelledby="delete-heading" onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <h2 id="delete-heading">{title}</h2>
    {children}
    {error&&<p className="field-error" role="alert">{machineError(projectError(error))}</p>}
    <div className="button-row"><button type="button" autoFocus disabled={busy} onClick={close}>{ui("취소")}</button>
      <button type="button" className="danger-text" disabled={busy||waiting} onClick={()=>{setBusy(true);setError('');void remove().then(close,(e:Error)=>{setError(e.message);setBusy(false);});}}>{busy?ui("삭제하는 중"):ui("삭제")}</button></div>
  </dialog>;
}

function BoardList({items,row}:{items:Flow[];row:(flow:Flow)=>ReactNode}){
  const [count,setCount]=useState(SHORT);
  return <><ul className="flow-list">{items.slice(0,count).map(row)}</ul>
    {items.length>count&&<button type="button" className="link-button more-boards" onClick={()=>setCount(count+100)}>{ui('{0}개 더 보기',projectNumber(items.length-count))}</button>}</>;
}

function NameField({label,initial='',save,close}:{label:string;initial?:string;save:(name:string)=>void;close:()=>void}){
  const [value,setValue]=useState(initial),done=useRef(false);
  const finish=(keep:boolean)=>{if(done.current)return;done.current=true;if(keep&&value.trim()&&value.trim()!==initial)save(value.trim());close();};
  return <input className="project-name" autoFocus aria-label={label} placeholder={ui("프로젝트 이름")} maxLength={80} value={value} onFocus={e=>e.currentTarget.select()} onChange={e=>setValue(e.target.value)}
    onClick={e=>e.preventDefault()} onKeyUp={e=>{if(e.key===' ')e.preventDefault();}} onBlur={()=>finish(true)} onKeyDown={e=>{
      if(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return;
      if(e.key==='Enter'){e.preventDefault();finish(true);}else if(e.key==='Escape'){e.stopPropagation();finish(false);}
    }}/>;
}

const still=()=>{};
export function Projects({flows,active,pick,api,human,history,loading,choosing,setChoosing=still,shelf:{shelf,edit:editShelf},add,remove,heading}:{
  /** Stays in sight with the tools below it while the boards scroll. */
  heading?:ReactNode;
  remove?:(id:string)=>Promise<void>;
  shelf:ShelfView;
  /** Starts a new board in this project. */
  add:(project:string)=>void;
  loading?:boolean;
  history:HistoryNavigation;
  flows:Flow[];active:string|null;pick:(id:string)=>void;api:Api;/** The owner. */human:boolean;
  /** Picking several boards to put them into one project. */
  choosing?:boolean;setChoosing?:(on:boolean)=>void;
}){
  useLanguage();
  const [projects,setProjects]=useState<Project[]>([]);
  useEffect(()=>{ history.update(projects); },[projects,history.update]);
  const [target,setTarget]=useState<string|null>(null);
  const [chooser,choose]=useState<'open'|'move'|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const {reply,refresh:refreshMachines}=useMachines();
  const sequence=useRef(0);
  const refresh=useCallback(async()=>{
    if (!human) return;
    const id=++sequence.current;
    try {
      const result=await api.projects();
      if (id===sequence.current) setProjects(previous=>result.projects.map(p=>{
        const last=previous.find(item=>item.path===p.path);
        // Activity arrives independently. Reusing unchanged records preserves map scroll and zoom.
        if(last && last.recap.length===p.recap.length && p.recap.every((r,i)=>r.id===last.recap[i].id && r.rev===last.recap[i].rev))
          return {...p,recap:last.recap};
        return p;
      }));
    } catch(e){ if(id===sequence.current) setError((e as Error).message); }
  },[api,human]);
  useEffect(()=>{
    void refresh();
    window.addEventListener('anthill-projects',refresh);
    window.addEventListener('focus',refresh);
    return ()=>{sequence.current++;window.removeEventListener('anthill-projects',refresh);window.removeEventListener('focus',refresh);};
  },[refresh]);
  const {owner,primary,known,boards,unassigned}=useMemo(()=>groupBoards(projects,flows),[projects,flows]);
  const associated = (id:string|null)=>id?owner.get(id):undefined;
  async function assign(id:string,value:string|null,primary:boolean,machine?:string){
    const result=await api.assignProject(id,value,primary,machine);
    sequence.current++;
    setProjects(result.projects);
    setTarget(null);
    setError('');
    if(reply?.machines.length)void refreshMachines();
    return result.projects;
  }
  async function configure(value:string|null,primary:boolean){
    if(!target || busy)return;
    setBusy(true);
    try {await assign(target,value,primary,value===null?undefined:associated(target)?.machine?.id);}
    catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  async function connect(path:string,name:string,machine:string){
    if(!history.ready()) throw new Error(ui('편집을 저장하는 중입니다. 잠시 후 다시 선택하세요.'));
    const moved=chooser==='move' && flows.find(f=>f.id===target);
    if(chooser==='move' && !moved) throw new Error(ui('옮길 보드를 다시 선택하세요.'));
    if(moved){
      const previous=associated(moved.id);
      if(previous?.path===path&&(previous.machine?.id??SERVER)===machine)return;
      const updated=await assign(moved.id,path,false,machine);
      history.open(updated,moved);
      return;
    }
    const {flow}=await api.connectProject(path,name,undefined,machine);
    if(reply?.machines.length)void refreshMachines();
    const {projects:updated}=await api.projects();
    sequence.current++;
    setProjects(updated);
    setTarget(null);
    setError('');
    history.open(updated,flow);
  }
  const configuring=target && flows.find(f=>f.id===target);
  const group=associated(target);
  const isPrimary=group?.links.some(l=>l.flow_id===target && l.primary);
  const change=(command:ShelfCommand)=>void editShelf(command).then(()=>setError('')).catch((e:Error)=>setError(e.message));
  /** The project being named: a new one, perhaps for this board, or one that is there. */
  const [naming,name]=useState<{flow?:string;project?:string}>();
  const [over,hover]=useState<string|null>();
  const [leaving,leave]=useState<Flow>();
  const menu:RowMenu={shelf,edit:change,ask:flow=>name({flow}),remove:remove&&leave};
  const row=(flow:Flow,p?:Project)=>{
    const place=runsAt(reply,flow.id);
    // The server is named at the foot of the sidebar, and a connected folder names its Mac once.
    return <BoardRow key={flow.id} flow={flow} current={!history.path&&flow.id===active} pick={pick} badge={p&&primary.has(flow.id)?ui('기본'):undefined} menu={p?{...menu,shelf:undefined}:menu}
      place={place} named={!p&&place?.machine.id!==SERVER}/>;
  };
  const list=(items:Flow[],p?:Project)=><BoardList items={items} row={flow=>row(flow,p)}/>;
  const {boards:shelved,loose}=useMemo(()=>shelve(unassigned,shelf),[unassigned,shelf]);
  // A pinned board stays pinned when it moves into a connected folder.
  const pinned=useMemo(()=>shelve(flows,shelf).pinned,[flows,shelf]);
  // On a long list that is folded away the last boards come first. A pinned one is in sight already.
  const grouped=projects.length>0||!!shelf?.projects.length;
  const recent=grouped&&unassigned.length>12?unassigned.filter(f=>!shelf?.pinned.includes(f.id)).slice(0,5):[];
  const [loosely,showLoose]=useState<boolean>(),openLoose=loosely??!recent.length;
  /** Dropping a board on a project puts it there. null takes it out of its project. */
  const drop=(project:string|null)=>({
    'data-over':over===project||undefined,
    onDragOver:(e:DragEvent)=>{
      const board=draggedBoard();
      // A board of a connected folder stays with that folder.
      if(!e.dataTransfer.types.includes(BOARD_DRAG)||board&&owner.has(board.id))return;
      e.preventDefault();e.dataTransfer.dropEffect='move';hover(project);
    },
    onDragLeave:(e:DragEvent)=>{if(!(e.relatedTarget instanceof Node&&e.currentTarget.contains(e.relatedTarget)))hover(undefined);},
    onDrop:(e:DragEvent)=>{
      const flow=e.dataTransfer.getData(BOARD_DRAG);
      hover(undefined);
      if(!flow||owner.has(flow))return;
      e.preventDefault();
      if((shelf?.boards[flow]??null)!==project)change({action:'move',flow_ids:[flow],project_id:project});
    },
  });

  const chosen=useCallback((project?:string)=>{
    setChoosing(false);
    if(project)localStorage.setItem('anthill.shelf.'+project,'open');
    requestAnimationFrame(()=>{
      const shelf=project&&document.getElementById('shelf-'+project);
      if(shelf)shelf.scrollIntoView({block:'nearest'});
      (shelf?shelf.querySelector('summary'):document.querySelector<HTMLElement>('.choose-toggle'))?.focus({preventScroll:true});
    });
  },[setChoosing]);
  if(choosing&&shelf)return <nav aria-label={ui("묶을 보드 고르기")} className="projects">{heading&&<div className="board-tools">{heading}</div>}<ChooseBoards flows={unassigned} shelf={shelf} edit={editShelf} close={chosen} left={flows.length-unassigned.length}/></nav>;
  return <nav aria-label={ui("보드 목록")} className="projects">
    <div className="board-tools">{heading}
      {shelf&&<button type="button" className="board-tool" onClick={()=>name({})}><Icon name="plus"/>{ui("새 프로젝트")}</button>}
      {naming&&!naming.project&&<NameField key={naming.flow} label={ui("새 프로젝트 이름")} save={value=>change({action:'create',name:value,flow_ids:naming.flow?[naming.flow]:undefined})} close={()=>name(undefined)}/>}
      {shelf&&!shelf.projects.length&&!naming&&!projects.length&&unassigned.length>1&&<button type="button" className="board-tool" onClick={()=>{setChoosing(true);document.querySelector<HTMLElement>('.choose-toggle')?.focus();}}><Icon name="folder"/>{ui("보드 여러 개 묶기")}</button>}
      {human&&<button type="button" className="board-tool" disabled={import.meta.env?.MODE==='lab'||loading||busy} onClick={()=>choose('open')}><Icon name="link"/>{ui("Mac 폴더 연결")}</button>}
    </div>
    {pinned.length>0&&<section><h3>{ui("고정")}</h3>{list(pinned)}</section>}
    {recent.length>0&&<section><h3>{ui("최근")}</h3><ul className="flow-list">{recent.map(flow=>row(flow))}</ul></section>}
    {!!shelf?.projects.length&&<section className="shelves"><h3>{ui("프로젝트")}</h3>
      {shelf.projects.map(p=>{
        const items=shelved.get(p.id)??[],key='anthill.shelf.'+p.id,saved=localStorage.getItem(key);
        return <details key={p.id} id={'shelf-'+p.id} className="project-tree shelf" {...drop(p.id)} open={saved?saved==='open':items.some(f=>f.id===active)}
          onToggle={e=>{if(e.target===e.currentTarget)localStorage.setItem(key,e.currentTarget.open?'open':'closed');}}>
          <summary><Icon name="folder"/>{naming?.project===p.id?<NameField label={ui("프로젝트 이름")} initial={p.name} save={value=>change({action:'rename',project_id:p.id,name:value})} close={()=>name(undefined)}/>:
            <span onDoubleClick={e=>{e.preventDefault();name({project:p.id});}}>{p.name}</span>}<small>{projectNumber(items.length)}</small></summary>
          {items.length?list(items):<p>{ui("비어 있습니다. 보드를 끌어다 놓으세요.")}</p>}
          <div className="shelf-tools"><button type="button" className="link-button" onClick={()=>add(p.id)}><Icon name="plus" size={13}/>{ui("보드")}</button>
            <button type="button" className="link-button" onClick={()=>name({project:p.id})}>{ui("이름 바꾸기")}</button>
            <button type="button" className="link-button" title={ui("보드는 지우지 않습니다")} onClick={()=>change({action:'remove',project_id:p.id})}>{ui("묶음 풀기")}</button></div>
        </details>;
      })}
    </section>}
    {projects.map(p=>{
      const home=(p.links.find(link=>link.primary)??p.links[0])?.flow_id;
      const disabled=!!loading||!home||!known.has(home);
      const place=p.machine&&placeOf(reply,p.machine.id);
      return <details key={p.path} className="project-tree" open={sessionStorage.getItem('anthill.folder.'+p.path)!=='closed'}
        onToggle={e=>sessionStorage.setItem('anthill.folder.'+p.path,e.currentTarget.open?'open':'closed')}>
      <summary title={p.path}>{p.name || basename(p.path)}{place&&<RunsAt place={place}/>}</summary>
      <button className="project-story" disabled={disabled} aria-pressed={history.path===p.path && !history.archive && !history.session}
        onClick={()=>history.show(p)}><Icon name="layout"/>{ui("운영 규칙")}<span>{ui('세션 {0}',projectNumber(p.activity.length))}</span></button>
      {list(boards.get(p)??[],p)}
      <Sessions project={p} history={history} disabled={disabled}/>
      <button className="project-story story-archive" disabled={disabled} aria-pressed={history.path===p.path && !!history.archive}
        onClick={()=>history.show(p,undefined,true)}><Icon name="file"/>{ui("작업 지도")}<span>{ui('기록 {0}',projectNumber(p.recap.length))}</span></button>
    </details>})}
    {grouped?<details className="loose-boards" {...drop(null)} open={openLoose} onToggle={e=>{if(e.target===e.currentTarget)showLoose(e.currentTarget.open);}}>
      <summary>{ui("프로젝트 없음")}<small>{projectNumber(loose.length)}</small></summary>{list(loose)}</details>:list(loose)}
    {import.meta.env?.MODE!=='lab' && active && human && !configuring && <button className="new-flow" onClick={()=>{setTarget(active);setError('');}}>
      <Icon name="dots"/>{ui("보드 설정")}</button>}
    {configuring && <section className="new-flow-form assignment-panel">
      <strong>{configuring.title}</strong>
      {group && <p>{isPrimary?ui('{0} · 기본 보드',group.name||basename(group.path)):group.name||basename(group.path)}</p>}
      <button disabled={busy || loading} onClick={()=>choose('move')}>{group?ui("다른 프로젝트로 이동"):ui("프로젝트에 넣기")}</button>
      {group && <button disabled={busy} onClick={()=>void configure(group.path,!isPrimary)}>
        {isPrimary?ui("기본 보드 해제"):ui("기본 보드로 지정")}</button>}
      {group && <button disabled={busy} onClick={()=>void configure(null,false)}>{ui("연결 해제")}</button>}
      <button className="link-button" disabled={busy} onClick={()=>setTarget(null)}>{ui("닫기")}</button>
    </section>}
    {chooser && <ProjectPicker projects={projects} api={api} connect={connect} close={()=>choose(null)}
      attach={chooser==='move' && configuring?itemTitle(configuring.title):undefined}/>}
    {error && <p role="alert" className="field-error">{machineError(projectError(error))}</p>}
    {leaving&&remove&&<DeleteBoard flow={leaving} api={api} remove={remove} close={()=>leave(undefined)}/>}
  </nav>;
}

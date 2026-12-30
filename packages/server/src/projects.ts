import { basename, sep } from 'node:path';
import type { AgentName, FlowMode } from '@aflow/core';
import type { Editing } from './editing.ts';
import { homedir } from 'node:os';
import type { Store } from './store.ts';
import { Activity, type ActivityRow } from './activity.ts';
import { projectFolder } from './folders.ts';
import type { Machines } from './machines.ts';
import { ApiError, text } from './errors.ts';
import { authorText } from './author-language.ts';
import { readProjectRules } from './project-rules.ts';
import { Recap, recapPath } from './recap.ts';

const folder = (path: string) => projectFolder(path) ?? null;
/** The other Macs, for what is in their folders. */
type Away = Pick<Machines, 'activityOf' | 'info' | 'ask'>;

/** The rules of a folder on this Mac, and what one session there did. */
export async function rulesOf(activity: Activity, path: string, harness: 'codex' | 'claude', session: string | null, connected: () => boolean, home?: string) {
  if (!connected()) throw new ApiError(404, authorText('연결된 프로젝트를 찾을 수 없습니다.'));
  const observations = session === null ? undefined : await activity.observe(path, harness, session);
  if (session !== null && !observations) throw new ApiError(404, authorText('프로젝트와 하네스에 일치하는 활동을 찾을 수 없습니다.'));
  const configuredHome = home === undefined ? process.env[harness === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'] : undefined;
  const result = await readProjectRules(path, home ?? homedir(), harness, configuredHome);
  if (!connected()) throw new ApiError(404, authorText('연결된 프로젝트를 찾을 수 없습니다.'));
  if (observations) {
    result.events = observations.events;
    result.notes.push(...observations.notes);
  }
  return result;
}

export class Projects {
  private readonly activity:Activity;
  private readonly recap:Recap;
  constructor(private store:Store, dataDir:string, private changed:()=>void, private activityHome?: string, private away?: Away){
    this.activity=new Activity(dataDir,changed,activityHome);
    this.recap=new Recap(store);
    this.configure();
  }
  private links() { return this.store.setting('projects') ?? []; }
  private configure() { this.activity.configure([...new Set(this.links().filter(link=>!link.machine).map(link=>link.path))]); }
  private activityOf(path:string, machine?:string) { return machine ? (this.away?.activityOf(machine,path) ?? []) as ActivityRow[] : this.activity.list(path); }
  /** Where the steps and commands of a board work. */
  folderOf(flow:string) { const link=this.links().find(link=>link.flow_id===flow); return link?.machine ? undefined : link?.path; }
  /** away: a program on another Mac asks. The same path there is another folder. */
  resolve(cwd:string,away=false) {
    const here=folder(cwd);
    // A folder of another Mac cannot be looked at from here, so it is known by its name.
    const within=(path:string|null,link:string)=>!!path && (path===link || path.startsWith(link+sep));
    const match=this.links().filter(link=>!!link.machine===away && within(link.machine ? cwd : here,link.path))
      .sort((a,b)=>b.path.length-a.path.length);
    if(!match.length) return null;
    return match.find(link=>link.path===match[0].path && link.primary)?.flow_id ?? null;
  }
  list() {
    const links=this.links();
    return {projects:[...new Set(links.map(l=>l.path))].map(path=>{
      const machine=links.find(l=>l.path===path)?.machine;
      return {
        path, name:links.find(l=>l.path===path && l.name)?.name,
        links:links.filter(l=>l.path===path), activity:this.activityOf(path,machine), recap:this.recap.list(path),
        ...(machine && this.away && {machine:this.away.info(machine)}),
      };
    })};
  }
  async rules(rawPath: unknown, harness: unknown, session: string | null) {
    const path = text(rawPath, 'path');
    if (harness !== 'codex' && harness !== 'claude') throw new ApiError(400, authorText('harness는 codex 또는 claude여야 합니다.'));
    if (session !== null && !/^[a-f0-9]{64}$/.test(session)) throw new ApiError(400, authorText('활동 행 ID를 확인하세요.'));
    const machine = this.links().find(link => link.path === path)?.machine;
    if (machine && this.away) return this.away.ask<Awaited<ReturnType<typeof readProjectRules>>>(machine, 'rules', { path, harness, session }, 60_000);
    const connected = () => this.links().some(link => link.path === path) && folder(path) === path;
    return rulesOf(this.activity, path, harness, session, connected, this.activityHome);
  }
  /** The folder as its own Mac names it. */
  async at(raw:unknown,machine?:string):Promise<string|null> {
    const path=text(raw,'path').trim();
    return machine && this.away ? this.away.ask<string|null>(machine,'project',{path}) : folder(path);
  }
  /** Boards of one folder are on one Mac. The same path on another is another folder. */
  private alone(path:string,machine?:string) {
    if(this.links().some(link=>link.path===path && link.machine!==machine)) throw new ApiError(409,authorText('같은 경로의 폴더가 이미 다른 Mac에 연결되어 있습니다. 먼저 그 연결을 풀어 주세요.'));
  }
  /** path: as at() gave it. */
  connect(editing:Editing,path:string|null,name?:string,board?:{title:string;mode:FlowMode;starter?:unknown;worker?:AgentName},machine?:string){
    if(!path) throw new ApiError(400,authorText('이 폴더를 찾을 수 없습니다. 목록을 새로고침하세요.'));
    const label=name?.trim() || basename(path);
    if(label.length>300 || /[\r\n]/.test(label)) throw new ApiError(400,authorText('프로젝트 이름을 확인하세요.'));
    this.alone(path,machine);
    const result=this.store.transaction(()=>{
      const links=this.links();
      const group=links.filter(link=>link.path===path);
      const existing=group.find(l=>l.primary) ?? group[0];
      if (existing && !board) return {flow:editing.doc(existing.flow_id).flow,created:false};
      if(board && !existing) throw new ApiError(409,authorText('연결이 해제됐습니다. 프로젝트를 다시 선택하세요.'));
      const doc=editing.newDocument(board?.title??label,board?.mode,board?.starter,board?.worker);
      this.store.saveDoc(doc);
      links.push({path,flow_id:doc.flow.id,primary:!existing,name:existing?.name ?? label,...(machine && {machine})});
      this.store.setSetting('projects',links);
      return {flow:doc.flow,created:true};
    });
    if(result.created) {
      this.configure();
      this.changed();
    }
    return result;
  }
  saveRecap(rawPath:unknown, rawEntry:unknown) {
    const path=recapPath(rawPath);
    if(!this.links().some(link=>link.path===path)) throw new ApiError(404,authorText('연결된 프로젝트를 찾을 수 없습니다.'));
    const entry=this.recap.save(path,rawEntry,this.activityOf(path,this.links().find(link=>link.path===path)?.machine));
    this.changed();
    return entry;
  }
  /** path: as at() gave it, or null for no folder. given: whether there was meant to be one. */
  update(id:string,path:string|null,primary:boolean,given=path!==null,machine?:string) {
    if(given && !path) throw new ApiError(400,authorText('프로젝트 폴더의 전체 경로를 입력하세요. 홈 폴더는 제외됩니다.'));
    const all=this.links(), was=all.find(link=>link.flow_id===id), at=was ? was.machine : this.store.machines.placeOf(id);
    // A run stays where it began, and works in the folder it began in.
    if((was||path) && (at||machine) && (at!==machine || was?.path!==(path??undefined)) && this.store.runs(id).some(run=>run.status==='running'||run.status==='waiting'))
      throw new ApiError(409,authorText('실행 중인 보드의 폴더 연결은 바꿀 수 없습니다. 끝나거나 멈춘 뒤에 다시 해 주세요.'));
    const links=all.filter(link=>link.flow_id!==id);
    if(path){
      this.alone(path,machine);
      if(primary) for(const link of links) if(link.path===path) link.primary=false;
      const name=all.find(l=>l.path===path && l.name)?.name;
      links.push({path,flow_id:id,primary,...(name?{name}:{}),...(machine?{machine}:{})});
    }
    // Never redirect a session to an arbitrary sibling after its primary board was removed.
    this.store.setSetting('projects',links);
    // A folder says where its board runs. What was chosen before has no say any more.
    if(path) this.store.machines.put(id);
    this.configure();
    this.changed();
    return this.list();
  }
  /** Links went away with their Mac. */
  linksChanged(){this.configure();this.changed();}
  close(){this.activity.close();}
}

import {blankTopics} from './ideaTools.ts';
import {getAppLocale,ui} from './i18n.ts';
import {useEffect,useMemo,useRef,useState} from 'react';
import {applyOps,isWorkSpec,newId,readPrompt,tr,type MakeKind,type WorkSpec,type FlowDoc,type FlowNode,type ImageEngine,type Op,type PromptGrown,type PromptLink,type PromptNamed,type PromptPart,type PromptPiece,type PromptSurvey} from '@aflow/core';
import type {Api} from './api.ts';
import {measure,nodeIndex} from './diagram.ts';
import {gridOps,leavesOf,promptBoard,RESULT_STEP} from './promptBoard.ts';

/*
 * From one long text to a board. The board stands at once, made by code alone. What a model adds comes after, in
 * small answers side by side: headings, names, detail, relations. Each lands on the board as it arrives, so
 * stopping halfway leaves a whole board, and one answer that fails leaves only its own pieces as they were.
 */
export type Detail='as-is'|'rich'|'fine';
export const details:Record<Detail,{name:string;topics:number;per:number}>={'as-is':{get name(){return ui('원문 그대로');},topics:0,per:0},rich:{get name(){return ui('풍부하게');},topics:4,per:7},fine:{get name(){return ui('아주 세밀하게');},topics:12,per:12}};
/** About how many notes a text becomes. */
export const expected=(leaves:number,detail:Detail)=>leaves+Math.round(details[detail].topics*details[detail].per*10/10)*10;
export interface Unfolding {what:string;done:number;total:number;count:number;failed:number}
const AT_ONCE=8,NAMES=60;

const sampled=(p:PromptPiece)=>p.kids?leavesOf(p.kids).slice(0,4).map(k=>k.text??'').join(' ').slice(0,240):(p.text??'').slice(0,240);
/** A heading over everything says nothing about how to divide what is below it. */
function topPieces(list:PromptPiece[]):PromptPiece[]{while(list.length===1&&list[0].kids?.length)list=list[0].kids;return list;}
async function pool<T>(jobs:(()=>Promise<T>)[],signal:AbortSignal,tell:(ok:boolean)=>void){
  const queue=[...jobs];let failed=0,over=0,first:Error|undefined;
  await Promise.all(Array.from({length:Math.min(AT_ONCE,queue.length)},async()=>{
    for(let job=queue.shift();job&&!signal.aborted;job=queue.shift()){
      let ok=false;
      for(let tries=0;tries<2&&!ok&&!signal.aborted;tries++)try{await job();ok=true;}catch(e){first??=e as Error;}
      over++;if(!ok)failed++;tell(ok);
      // The first few all failing means the model cannot be reached. The rest would only repeat it.
      if(failed>=4&&failed===over)queue.length=0;
    }
  }));
  return {failed,first};
}

interface Hands {doc:()=>FlowDoc|undefined;apply:(ops:Op[])=>boolean;api:Api;tell:(now:Unfolding)=>void;signal:AbortSignal;fit:()=>void;/** The first pieces stand on the board. */started?:()=>void;/** The board of the text was taken away in the meantime. */gone?:()=>void}
const settle=()=>new Promise<void>(done=>setTimeout(done,40));

export async function unfold({doc,apply,api,tell,signal,fit,started,gone}:Hands,text:string,detail:Detail,{agent,engine}:{agent?:Pick<FlowNode,'agent'|'model'|'effort'>;engine:ImageEngine}){
  const found=doc();
  if(!found)return;
  const clear:Op[]=blankTopics(found).map(id=>({op:'node.delete',id}));
  const start=clear.length?applyOps(found,clear):found,fresh=!start.nodes.length;
  const locale=getAppLocale(),title=tr(locale,'글'),step=tr(locale,RESULT_STEP);
  const flow=start.flow.id,read=readPrompt(text,locale),board=promptBoard(start,text,{agent,title},read);
  const state:Unfolding={what:ui('글을 나누는 중'),done:0,total:0,count:board.count,failed:0};
  const say=(next:Partial<Unfolding>)=>{Object.assign(state,next);if(!signal.aborted)tell({...state});};
  /** Leaves out what the user took away in the meantime. */
  const put=async(ops:Op[],folders:string[]=[])=>{
    const now=doc();
    if(!now||now.flow.id!==flow||signal.aborted)return;
    const known=new Set(now.nodes.map(n=>n.id));
    if(!known.has(board.folder)){gone?.();return;}
    const ok=ops.filter(o=>{if(o.op==='node.add'){if(o.node.group&&!known.has(o.node.group))return false;known.add(o.node.id);return true;}return o.op==='node.update'?known.has(o.id):o.op==='edge.add'?known.has(o.edge.source)&&known.has(o.edge.target):true;});
    if(!ok.length&&!folders.length)return;
    // Everything arrives where it stays. Added first and placed later, it would push its neighbours aside in between.
    const next=applyOps(now,ok),at=new Map(gridOps(next,folders.filter(id=>nodeIndex(next).has(id))).flatMap(o=>o.op==='node.update'?[[o.id,o.set] as const]:[]));
    const added=new Set(ok.flatMap(o=>o.op==='node.add'?[o.node.id]:[]));
    const placed=ok.map((o):Op=>o.op==='node.add'&&at.has(o.node.id)?{op:'node.add',node:{...o.node,...at.get(o.node.id)} as typeof o.node}:o);
    for(const [id,set] of at){const n=nodeIndex(next).get(id)!;if(!added.has(id)&&(n.x!==set.x||n.y!==set.y))placed.push({op:'node.update',id,set});}
    // The step that carries the text out stands beside the folder, whatever size that has become.
    if(folders.includes(board.folder)&&known.has(board.step)){
      const done=applyOps(now,placed),box=nodeIndex(done).get(board.folder),size=measure(done).get(board.folder);
      if(box&&size)placed.push({op:'node.update',id:board.step,set:{x:box.x+size.width+140,y:Math.round(box.y+size.height/2-32)}});
    }
    // Only what the board took is counted.
    if(placed.length&&apply(placed))state.count+=added.size;
    await settle();
  };
  if(!apply([...clear,...board.ops]))throw new Error(ui('보드에 펼치지 못했습니다. 연결을 확인하고 다시 시도해 주세요.'));
  started?.();
  await settle();fit();

  // ---- headings ----
  const {topics,per}=details[detail],tops=topPieces(read.pieces),asked=tops.slice(0,240),id=(p:PromptPiece)=>board.ids.get(p)!;
  const errors:Error[]=[];
  say({what:ui('갈래를 나누는 중')});
  let survey:PromptSurvey|undefined;
  try{survey=await api.outline<PromptSurvey>(flow,{action:'survey',text,topics,items:asked.map((p,i)=>({i,title:p.title,text:sampled(p)}))},signal,locale);}catch(e){errors.push(e as Error);}
  if(signal.aborted)return;
  // Sections the text already has are the author's own. New ones are only made for pieces that lie loose.
  const own=tops.length<=14&&tops.filter(p=>p.kids).length>=tops.length*.6;
  const home=tops===read.pieces?board.folder:[...board.ids].find(([p])=>p.kids===tops)?.[1]??board.folder;
  const sections:{title:string;id:string;topics:string[];said:string[]}[]=[];
  if(survey){
    const ops:Op[]=[];
    survey.sections.forEach((s,k)=>{
      const members=s.pieces.map(i=>asked[i]).filter(Boolean),said=members.flatMap(p=>leavesOf([p])).map(p=>p.text??'').filter(Boolean).slice(0,60);
      const kept=own&&members.length===1&&members[0].kids?id(members[0]):undefined;
      if(own&&!kept&&!s.topics.length)return;
      const section=kept??newId('n');
      if(!kept){
        ops.push({op:'node.add',node:{id:section,kind:'group',group:home,title:s.title,order:own?100+k:k+1,collapsed:true,part:{at:0,lead:'',...(!members.length&&{by:'model' as const})}}});
        if(!own)members.forEach((p,i)=>ops.push({op:'node.update',id:id(p),set:{group:section,order:i+1}}));
      }
      sections.push({title:s.title,id:section,topics:s.topics,said});
    });
    const latest=doc();
    if(nodeIndex(latest??start).get(board.folder)?.title===title&&survey.title)ops.push({op:'node.update',id:board.folder,set:{title:survey.title}});
    if(fresh&&!start.flow.goal&&!latest?.flow.goal&&survey.goal)ops.push({op:'flow.update',set:{goal:survey.goal}});
    const makes=isWorkSpec(survey.makes&&{kind:survey.makes} as WorkSpec)?{kind:survey.makes} as WorkSpec:survey.makes&&{kind:survey.makes as MakeKind,ratio:survey.ratio??(survey.makes==='cards'?'2:3' as const:survey.makes==='video'?'16:9' as const:'1:1' as const),engine:survey.makes==='video'?'grok' as const:engine==='none'&&survey.makes==='images'?'codex' as const:engine};
    const out=nodeIndex(latest??start).get(board.step);
    if(out)ops.push({op:'node.update',id:board.step,set:{...(out.title===step&&{title:survey.step||step}),...(makes?{makes}:{body:tr(locale,'앞의 글을 지시로 받아 그대로 해내고, 결과만 내세요.')})}});
    await put(ops,[...new Set([...sections.map(s=>s.id),home,board.folder])]);
    fit();
  }
  const goal=survey?.goal??'';

  // ---- names, and detail beside them ----
  const pieces=[...board.ids].filter(([p])=>p.kids||p.text),batches:[PromptPiece,string][][]=[];
  for(let i=0;i<pieces.length;i+=NAMES)batches.push(pieces.slice(i,i+NAMES));
  const after=text.length+1000,json=read.form==='json',grown:{id:string;title:string;text:string}[]=[];
  const naming=batches.map(batch=>async()=>{
    const {names}=await api.outline<{names:PromptNamed[]}>(flow,{action:'names',goal,items:batch.map(([p],i)=>({i,title:p.title,text:sampled(p)}))},signal,locale);
    const now=doc();if(!now)return;
    await put(names.flatMap(({i,name,alts}):Op[]=>{const [piece,node]=batch[i],n=nodeIndex(now).get(node);if(!n||n.title!==piece.title)return [];return [{op:'node.update',id:node,set:{...(name&&{title:name}),...(alts.length&&!piece.kids&&n.part&&{part:{...n.part,alts}})}}];}));
  });
  const growing=sections.flatMap((s,k)=>{
    const jobs:(()=>Promise<void>)[]=[],others=sections.filter(o=>o!==s).map(o=>o.title);
    for(let i=0;i<s.topics.length;i+=3){
      const some=s.topics.slice(i,i+3);
      jobs.push(async()=>{
        const {topics:list}=await api.outline<{topics:PromptGrown[]}>(flow,{action:'grow',goal:goal+(text.length<1500?'\n'+text:''),section:s.title,topics:some,per,said:s.said.slice(0,40),others},signal,locale);
        const ops:Op[]=[],folders:string[]=[];
        list.forEach(({topic,items},t)=>{
          const box=newId('n'),at=after+k+(i+t)/100;folders.push(box);
          ops.push({op:'node.add',node:{id:box,kind:'group',group:s.id,title:topic,order:200+i+t,collapsed:true,part:json?{at,lead:',\n'+JSON.stringify(s.title+' · '+topic)+': {',end:at+.0099,tail:'\n}',by:'model'}:{at,lead:'\n\n['+s.title+' · '+topic+']',by:'model'}}});
          items.forEach((item,j)=>ops.push({op:'node.add',node:{id:newId('n'),kind:'note',group:box,title:item.name,order:j,answer:item.text,
            part:{at:at+(j+1)/10000,lead:json?',\n  '+JSON.stringify(item.name+(items.findIndex(o=>o.name===item.name)<j?' '+(j+1):''))+': "':'\n- ',...(json&&{tail:'"',json:'string' as const}),by:'model',...(item.alts.length&&{alts:item.alts})}}}));
          grown.push({id:box,title:s.title+' · '+topic,text:items.slice(0,4).map(item=>item.text).join(' ').slice(0,300)});
        });
        await put(ops,[...folders,s.id]);say({});
      });
    }
    return jobs;
  });
  const jobs=[...naming,...growing];
  if(!errors.length&&jobs.length){
    say({what:growing.length?ui('이름을 붙이고 세부를 채우는 중'):ui('조각마다 이름을 붙이는 중'),done:0,total:jobs.length});
    const {failed,first}=await pool(jobs,signal,()=>say({done:state.done+1}));
    say({failed});if(first&&failed)errors.push(first);
  }
  if(signal.aborted)return;

  // ---- relations ----
  let clashes=0;
  if(!errors.length||state.failed<jobs.length/2&&survey){
    say({what:ui('서로 이어지는 곳을 찾는 중'),done:0,total:1});
    const now=doc(),named=(node:string,p:PromptPart|undefined,title:string,said:string)=>({node,title,text:said.slice(0,160),in:folderName(now,node)});
    const loose=now?[...board.ids].filter(([p,node])=>!p.kids&&nodeIndex(now).has(node)).map(([p,node])=>named(node,p.part,nodeIndex(now!).get(node)!.title,p.text??'')):[];
    const sets=[loose.slice(0,260),grown.filter(g=>now&&nodeIndex(now).has(g.id)).slice(0,160).map(g=>({node:g.id,title:g.title,text:g.text,in:g.title.split(' · ')[0]}))].filter(set=>set.length>3);
    const {failed,first}=await pool(sets.map(set=>async()=>{
      const {links}=await api.outline<{links:PromptLink[]}>(flow,{action:'links',goal,items:set.map((item,i)=>({i,title:item.title,text:item.text,in:item.in}))},signal,locale);
      clashes+=links.filter(l=>l.kind==='clash').length;
      await put(links.map((l):Op=>({op:'edge.add',edge:{id:newId('e'),source:set[l.from].node,target:set[l.to].node,type:'prompt-'+l.kind,description:l.why,...(l.kind==='clash'&&{label:tr(locale,'부딪힘')})}})));
    }),signal,()=>say({done:state.done+1}));
    if(failed&&first)errors.push(first);
  }
  return {count:state.count,clashes,failed:state.failed,error:errors[0]?.message};
}
function folderName(doc:FlowDoc|undefined,node:string){const at=doc&&nodeIndex(doc).get(node)?.group;return (at&&nodeIndex(doc!).get(at)?.title)||'';}

export interface Unfolder {now?:Unfolding;note?:string;begin:(text:string,detail:Detail,started?:()=>void)=>void;stop:()=>void;dismiss:()=>void}
/** Kept by the board, so it goes on while other tabs are open. */
export function useUnfold({doc,apply,api,fit,profile}:{doc?:FlowDoc;apply:(ops:Op[],as?:string)=>boolean;api:Api;fit:()=>void;profile?:{assistant?:{agent:string;model:string|null;effort:string|null};imageEngine?:ImageEngine}}):Unfolder{
  const [now,setNow]=useState<Unfolding>(),[note,setNote]=useState<string>(),job=useRef<AbortController>(undefined),latest=useRef({doc,apply,fit});
  latest.current={doc,apply,fit};
  useEffect(()=>()=>job.current?.abort(),[]);
  useEffect(()=>{if(!note)return;const timer=setTimeout(()=>setNote(undefined),12_000);return ()=>clearTimeout(timer);},[note]);
  return useMemo(()=>({now,note,dismiss:()=>setNote(undefined),stop:()=>{job.current?.abort();setNow(undefined);setNote(ui('여기까지 펼쳤습니다.'));},
    begin:(text,detail,started)=>{
      job.current?.abort();
      const own=job.current=new AbortController(),as=profile?.assistant,whole=newId('u');
      setNote(undefined);
      setNow({what:ui('글을 나누는 중'),done:0,total:0,count:0,failed:0});
      void unfold({doc:()=>latest.current.doc,apply:ops=>latest.current.apply(ops,whole),started,gone:()=>{if(job.current===own){own.abort();setNow(undefined);setNote(ui('펼친 묶음을 지워서 여기서 멈췄습니다.'));}},fit:()=>latest.current.fit(),api,signal:own.signal,tell:next=>{if(job.current===own)setNow(next);}},text,detail,
        {engine:profile?.imageEngine??'codex',agent:as&&as.agent!=='manual'?{agent:as.agent as FlowNode['agent'],...(as.model&&{model:as.model}),...(as.effort&&{effort:as.effort})}:undefined})
        .then(end=>{if(end&&job.current===own)setNote([
          ui('노드 {0}개로 펼쳤습니다.',end.count.toLocaleString(getAppLocale())),
          end.clashes&&ui('서로 부딪히는 곳이 {0}군데 있습니다.',end.clashes),
          end.error&&ui('일부는 이름이나 세부를 채우지 못했습니다. {0}',end.error),
        ].filter(Boolean).join(' '));},
          e=>{if(job.current===own&&!own.signal.aborted)setNote((e as Error).message);})
        .finally(()=>{if(job.current===own)setNow(undefined);});
    }}),[now,note,api,profile]);
}

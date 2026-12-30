import { ui } from './i18n.ts';
import {useEffect,useId,useState} from 'react';
import {CARD_RATIOS,WORK_KINDS,isDrawn,type AnyKind,type CardRatio,type DrawSpec,type MakeKind,type MakeSpec,type WorkKind,type FlowDoc,type FlowNode,type ImageEngine,type Op} from '@aflow/core';
import { isRunComposition } from './RunInputValues.ts';
import type {Api} from './api.ts';
import {parseArgv,parseLines,resultPortOps} from './field-values.ts';
import {ideaText,updateIdeaText} from './ideaTools.ts';
import {itemTitle} from './labels.ts';
import {ModelMenu} from './ModelMenu.tsx';
import type {Choice} from './modelChoice.ts';
import {EditableField} from './StylePanel.tsx';
import {workOf} from './work.ts';
import {PieceFields} from './Pieces.tsx';
import {ControlField,ControlSetup,EachRow} from './Controls.tsx';
import {LinksButton} from './ProgramNote.tsx';
import {FileFields} from './files.tsx';
import {useMachines} from './machines.tsx';

export const makeNames:Record<AnyKind,string>={images:'이미지',cards:'카드',video:'영상',table:'표',choices:'후보',slides:'발표 자료',page:'화면',files:'파일'};
const styleHints:Record<WorkKind,string>={table:'예: 가격이 낮은 순',choices:'예: 서로 다른 동네로',slides:'예: 차분한 남색, 8장',page:'예: 밝고 큰 글씨',files:'예: 파이썬, 한 파일로'};
const styles=['사진','필름 사진','일러스트','유화','수채화','연필 스케치','3D 렌더','애니메이션','픽셀 아트','미니멀 그래픽'];
const ratioNames:Record<CardRatio,string>={'2:3':'세로','4:5':'세로 짧게','1:1':'정사각','9:16':'세로 길게','16:9':'가로'};
/** Whether Grok can draw on this computer. undefined while asking. */
export function useGrok(api?:Api,wanted=true){
  const [state,set]=useState<{installed:boolean;ready:boolean}>();
  useEffect(()=>{if(!api||!wanted)return;let gone=false;api.engines().then(r=>{if(!gone)set(r.grok);},()=>{});return ()=>{gone=true;};},[api,wanted]);
  return state;
}
export function EngineSelect({api,value,save,label,plain=true}:{/** Whether going without a picture makes sense. */plain?:boolean;api?:Api;value:ImageEngine;save:(engine:ImageEngine)=>unknown;label:string}){
  const grok=useGrok(api);
  return <><select aria-label={label} value={value} onChange={e=>save(e.target.value as ImageEngine)}>
      <option value="codex">{ui("Codex · GPT 이미지")}</option><option value="grok">Grok · Imagine{grok&&!grok.ready?grok.installed?ui(' (로그인 필요)'):ui(' (설치 필요)'):''}</option>{(plain||value==='none')&&<option value="none">{ui("그림 없이 색과 글자만")}</option>}</select>
    {value==='grok'&&grok&&!grok.ready&&<small className="warning-text">{grok.installed?ui('터미널에서 grok login을 실행하면 쓸 수 있습니다.'):<>{ui('이 Mac에 Grok이 없습니다. 연결 점검에서 설치하세요.')}{' '}<LinksButton/></>}</small>}</>;
}

/** What comes out of a step: words, or files. */
function Makes({api,value,save}:{api?:Api;value?:MakeSpec;save:(next:MakeSpec|null)=>unknown}){
  const list=useId(),drawn=isDrawn(value)?value:undefined,set=(next:Partial<DrawSpec>)=>save({...value!,...next} as MakeSpec);
  const written=(kind:string):kind is WorkKind=>WORK_KINDS.some(one=>one===kind);
  const choose=(kind:AnyKind|'')=>kind&&written(kind)?save({kind,...(value&&!drawn&&value.style&&{style:value.style})}):kind?save({...(drawn?.style&&{style:drawn.style}),kind:kind as MakeKind,ratio:drawn?.ratio??(kind==='cards'?'2:3':kind==='video'?'16:9':'1:1'),engine:kind==='video'?'grok':drawn&&(drawn.engine!=='none'||kind==='cards')?drawn.engine:'codex'}):save(null);
  return <div className="field work-makes"><span>{ui("결과물")}</span>
    <select aria-label={ui("결과물")} value={value?.kind??''} onChange={e=>choose(e.target.value as AnyKind|'')}>
      <option value="">{ui("글 · 보고서, 원고, 답변")}</option>
      <optgroup label={ui("자료")}><option value="table">{ui("표 · 정렬, 차트, 엑셀")}</option><option value="choices">{ui("후보 · 견주고 고르기")}</option><option value="slides">{ui("발표 자료 · PPT")}</option></optgroup>
      <optgroup label={ui("만들기")}><option value="page">{ui("화면 · 움직이는 웹페이지")}</option><option value="files">{ui("파일 · 코드, 일정, 자막")}</option></optgroup>
      <optgroup label={ui("그리기")}><option value="images">{ui("이미지 · 사진, 그림")}</option><option value="cards">{ui("카드 · 이미지에 글자 얹기")}</option><option value="video">{ui("영상 · 짧은 클립")}</option></optgroup></select>
    {value&&!drawn&&<input aria-label={ui("바라는 모양")} defaultValue={value.style??''} key={value.kind+(value.style??'')} placeholder={ui('{0} (선택)',ui(styleHints[value.kind as WorkKind]))} onBlur={e=>{const style=e.target.value.trim();if(style!==(value.style??''))save({kind:value.kind as WorkKind,...(style&&{style})});}} onKeyDown={e=>{if(e.key==='Enter'&&!isRunComposition(e.nativeEvent))e.currentTarget.blur();}}/>}
    {drawn&&<>
      <div className="make-row"><select aria-label={ui("비율")} value={drawn.ratio} onChange={e=>set({ratio:e.target.value as CardRatio})}>{CARD_RATIOS.map(r=><option key={r} value={r}>{r} {ui(ratioNames[r])}</option>)}</select>
        <input list={list} aria-label={ui("그림체")} defaultValue={drawn.style??''} key={drawn.style??''} placeholder={ui("그림체 (비우면 알아서)")} onBlur={e=>{const style=e.target.value.trim();if(style!==(drawn.style??''))set({style:style||undefined});}} onKeyDown={e=>{if(e.key==='Enter'&&!isRunComposition(e.nativeEvent))e.currentTarget.blur();}}/>
        <datalist id={list}>{styles.map(s=><option key={s} value={ui(s)}/>)}</datalist></div>
      {drawn.kind==='video'?<small className="muted">{ui("Grok이 6초 안팎의 클립을 만듭니다.")}</small>:<EngineSelect api={api} label={ui("이미지 엔진")} plain={drawn.kind==='cards'} value={drawn.engine} save={engine=>set({engine})}/>}
    </>}</div>;
}

/** What a step needs from the user, by who does it. The properties and the run panel show the same fields. */
export function WorkFields({doc,node,edit,api,guest}:{doc:FlowDoc;node:FlowNode;edit:(ops:Op[])=>boolean;api?:Api;guest?:boolean}){
  const {reply}=useMachines(),machine=reply?.boards[doc.flow.id];
  const update=(set:Partial<FlowNode>|Record<string,unknown>)=>edit([{op:'node.update',id:node.id,set:set as Partial<FlowNode>}]);
  const work=workOf(node),title=itemTitle(node.title);
  if(work==='write'&&node.control&&node.control.kind!=='text')return <>{ideaText(node.body).trim()&&<p className="muted">{ideaText(node.body)}</p>}<ControlField doc={doc} node={node} edit={edit} api={guest?undefined:api}/>{!guest&&<><EachRow doc={doc} node={node} edit={edit}/><ControlSetup doc={doc} node={node} edit={edit}/></>}</>;
  if(work==='write')return <><EditableField label={node.part?ui('내용'):ui('적을 내용')} value={node.answer??''} rows={node.part?3:2} placeholder={ui("예: 강릉, 바다가 보이는 숙소")}
    hint={node.part?undefined:ui('다음 단계가 이 내용을 이어받습니다.')} save={answer=>update({answer})}/>{!node.part&&!guest&&<><FileFields doc={doc} node={node} edit={edit} api={api}/><ControlSetup doc={doc} node={node} edit={edit}/></>}<PieceFields node={node} edit={edit}/></>;
  const body=(label:string,placeholder:string,hint?:string)=><EditableField label={label} value={ideaText(node.body)} rows={3} placeholder={placeholder} hint={hint}
    save={text=>update({body:updateIdeaText(node.body,text)})}/>;
  const asks=work==='agent'||work==='decision'&&!node.rule;
  if(!asks&&work!=='approval'&&work!=='task'&&work!=='decision')return null;
  return <>
    {work==='agent'&&body(ui('할 일'),ui('예: ‘{0}’에 맞는 후보를 셋 찾아 이유와 함께 정리해 줘',title),node.body.trim()?undefined:ui('비워 두면 제목만 보고 합니다.'))}
    {asks&&!guest&&<FileFields doc={doc} node={node} edit={edit} api={api} label={ui("참고 파일 붙이기")}/>}
    {work==='agent'&&!guest&&<Makes api={api} value={node.makes} save={makes=>update({makes})}/>}
    {work==='agent'&&!guest&&node.agent!=='manual'&&(node.each||doc.edges.some(e=>e.target===node.id))&&<label className="check-row" title={ui("앞 단계의 표나 목록을 받아 항목 수만큼 에이전트가 나란히 일하고, 결과를 하나로 모읍니다")}><input type="checkbox" checked={!!node.each} onChange={e=>update({each:e.target.checked||null})}/>{ui("목록의 항목마다 따로 하기")}</label>}
    {work==='approval'&&body(ui('확인할 내용'),ui('예: 금액과 날짜가 맞는지'))}
    {work==='decision'&&<>
      {asks&&body(ui('판단 기준'),ui('예: 예산 50만 원을 넘는지'))}
      {!guest&&<EditableField label={ui("나올 수 있는 결과")} value={node.outcomes?.join('\n')??''} rows={2} hint={ui("한 줄에 하나씩 적으면 결과마다 나가는 출력이 생깁니다.")}
        save={text=>{const outcomes=parseLines(text);return edit([{op:'node.update',id:node.id,set:{outcomes}},...resultPortOps(doc,node,outcomes)]);}}/>}
    </>}
    {work==='task'&&!guest&&<EditableField label={ui("실행 명령")} value={node.run?.join('\n')??''} rows={3} mono hint={ui("첫 줄에 명령, 다음 줄부터 인수를 하나씩 적습니다. 실행 전에 승인을 받습니다.")}
      save={text=>update({run:parseArgv(text)})}/>}
    {asks&&api&&!guest&&<div className="field work-model"><span>{ui("모델")}</span>
      <ModelMenu api={api} machine={machine} label={ui("이 단계를 할 모델")} manual={ui("열어 둔 대화에서 하기")} value={{agent:node.agent??'codex',model:node.model??null,effort:node.effort??null} as Choice}
        save={({agent,model,effort})=>update({agent,model,effort})}/></div>}
  </>;
}

import {newId,normalizeNode,templateDoc,templates,tr,type AgentName,type AppLocale,type FlowDoc} from '@aflow/core';
import {ApiError} from './errors.ts';
import {requestLocale} from './language.ts';

/** Build the whole example before persisting or linking a board. It never includes executable operations. */
export function startConcept(doc:FlowDoc, starter:unknown, worker:AgentName='codex', locale:AppLocale=requestLocale()):FlowDoc {
  if(doc.flow.mode!=='concept')throw new ApiError(400,tr(locale,'템플릿을 선택하세요.'));
  doc.flow.brainstorm = true;
  if(starter==='blank')return doc;
  if(starter==='topic'||starter==='brainstorm'){
    doc.nodes.push(normalizeNode({id:newId('n'),title:doc.flow.title,kind:'draft',
      style:{shape:starter==='topic'?'pill':'rounded',bold:true,font_size:15,fill:'#006654',text:'#ffffff'}}));
    return doc;
  }
  if(starter==='practice'){
    // The guide points at this node by ID. See guideSteps.ts.
    doc.nodes.push(normalizeNode({id:'n_practice_topic',title:tr(locale,'동네 서점 소개 글'),kind:'draft',
      style:{shape:'pill',bold:true,font_size:15,fill:'#006654',text:'#ffffff'}}));
    return doc;
  }
  const template=templates.find(t=>t.id===starter);
  if(!template)throw new ApiError(400,tr(locale,'템플릿을 선택하세요.'));
  // The templates name Codex. On a Mac that works with another program its steps go there.
  const board=templateDoc(template,doc.flow,locale);
  return {...board,nodes:board.nodes.map(node=>node.agent==='codex'?{...node,agent:worker}:node)};
}

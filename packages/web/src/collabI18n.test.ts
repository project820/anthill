import assert from 'node:assert/strict';
import { test } from 'node:test';
import React, { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { appLocales, tr, type FlowDoc, type Op, type RoomState } from '@aflow/core';
import messages from '../../core/src/locales/collab.ts';
import { DiscussionMessage } from './Collaboration.tsx';
import { commentPointTitle, moduleLabel, type CommentPoint } from './commentTarget.ts';
import { conversationDraftRequest } from './ConversationDraft.ts';
import { DecisionActions, evidenceValue, SuggestionActions, visibleStatus } from './Evidence.tsx';
import { setAppLocale } from './i18n.ts';
import { findMention, isRoomMemberName, mentionKeyAction, mentionOptions, replaceMention, trackMentionBoundaries } from './mentions.ts';
import { editRecovery } from './realtime.ts';
import { ProposalCard } from './ProposalCard.tsx';
import { describeOp } from './Threads.tsx';

type Button = ReactElement<{ onClick: () => unknown; children: string }>;

test('모든 언어에서 결정·보류·취소 버튼을 표시하고 기존 원문 값을 전송한다', async () => {
  const cases = [
    ['결정 기록','나중에 보기','채택','보류','취소'],
    ['Record decision','Review later','Adopt','Hold','Cancel'],
    ['決定を記録','後で確認','採用','保留','キャンセル'],
    ['记录决定','稍后查看','采用','暂缓','取消'],
    ['記錄決定','稍後查看','採用','暫緩','取消'],
    ['Registrar decisión','Ver más tarde','Adoptar','Posponer','Cancelar'],
    ['Consigner la décision','Voir plus tard','Retenir','Mettre en attente','Annuler'],
  ];
  const note = '原因 {0} · aprouvé · \u{20000}';
  try {
    for (const [index, locale] of appLocales.entries()) {
      setAppLocale(locale);
      const calls: [string,string|undefined,string|undefined][] = [];
      const send = async (kind:string,value?:string,reason?:string) => {
        calls.push([kind,value,reason]);
        return true;
      };
      let clears = 0, resets = 0;
      const props = {
        status:'승인 요청' as const, release:false, company:'', note, canApprove:true, send,
        clear:()=>clears++, reset:()=>resets++,
      };
      const decision = DecisionActions(props);
      const proposal = SuggestionActions({send,intent:note});
      const [approve,misc] = decision.props.children as [Button,Button];
      const options = proposal.props.children as Button[];
      const controls = [approve,misc,...options];
      const html = renderToStaticMarkup(createElement(React.Fragment,null,decision,proposal));
      for (const label of cases[index]) assert.ok(html.includes(label),locale+' · '+label);
      for (const control of controls) await control.props.onClick();
      assert.deepEqual(calls, [
        ['approve','현재 내용',note], ['defer','',note],
        ['suggestion','채택',note], ['suggestion','보류',note], ['suggestion','취소',note],
      ],locale);
      assert.equal(clears,1,locale);
      assert.equal(resets,1,locale);
      assert.equal(evidenceValue({kind:'adopt',value:'취소',flowId:'board'}),'취소',locale);
      assert.equal(evidenceValue({kind:'request',value:'채택',flowId:'board'}),'채택',locale);
      assert.equal(visibleStatus('승인',false),index===0?'결정함':messages['결정함'][index-1],locale);
    }
  } finally { setAppLocale('ko'); }
});

test('언어를 바꿔도 사용자 문구와 명령, 담당 토큰, 대화 분기 표지를 보존한다', () => {
  const title='제목 없음';
  const original='Mi texto {0} · 예시 입력 / dossier';
  const doc={flow:{id:'board',rev:1},nodes:[{id:'run',title}],edges:[]} as unknown as FlowDoc;
  const change:Op={op:'node.update',id:'run',set:{run:['echo','中文 {0}','quotes "']}};
  try {
    for(const locale of appLocales){
      setAppLocale(locale);
      const diff=describeOp(change,doc);
      const placeholder=tr(locale,'새 노드');
      const ops:Op[]=[
        {op:'node.add',node:{id:'default',kind:'draft',title:placeholder}},
        {op:'node.add',node:{id:'literal',kind:'draft',title:placeholder,titleLiteral:true}},
      ];
      assert.deepEqual(editRecovery(doc,ops.slice(0,1),false).drafts,[],locale);
      assert.deepEqual(editRecovery(doc,ops,false).drafts,[placeholder],locale);
      assert.ok(diff.includes(title),locale);
      assert.ok(diff.includes(change.set.run!.map(value=>JSON.stringify(value)).join(' ')),locale);
      assert.equal(commentPointTitle({target:{type:'node',id:'run'},title} as CommentPoint),title,locale);
      assert.ok(moduleLabel(999).includes(new Intl.NumberFormat(locale).format(1000)),locale);
      const request=conversationDraftRequest(original);
      assert.equal(request.split('\n')[0],tr(locale,'대화에서 재사용할 플로우를 제안해 주세요.'),locale);
      assert.ok(request.includes('inputs.이름'),locale);
      assert.ok(request.endsWith('> '+original),locale);
    }
  } finally {setAppLocale('ko');}
});

test('협업, 제안 카드의 아리아와 화면 문구를 렌더할 때 번역한다', () => {
  const owner = {id:'owner',name:'소유자'};
  const member = {id:'editor-1',name:'小林Élodie'};
  const room: RoomState = {owner:true, self:owner, enabled:true, members:[owner,member]};
  const message={id:'msg',author:member.name,authorId:member.id,body:'我想取消订单 {1}',created_at:'2026-12-30T10:00:00Z',agents:['Codex' as const]};
  const noop=()=>assert.fail('렌더 중 변경이나 전송을 실행했습니다.');
  const idea={id:'idea',title:'Annuler la commande',kind:'idea' as const,why:'작성자 원문',status:'open' as const};
  try{
    for(const [index,locale] of appLocales.entries()){
      setAppLocale(locale);
      const html=renderToStaticMarkup(createElement(DiscussionMessage,{room,message,ask:async()=>noop()}));
      const action=index===0?'{0} 답변 요청':messages['{0} 답변 요청'][index-1];
      assert.ok(html.includes(action.replace('{0}','Codex')),locale);
      assert.ok(html.includes(member.name),locale);
      assert.ok(html.includes(message.body),locale);
      const card=renderToStaticMarkup(createElement(ProposalCard,{
        idea,row:{busy:false,onInspect:noop,onHold:noop,onAdopt:noop},
      }));
      const add=index===0?'{0} 가지로 추가':messages['{0} 가지로 추가'][index-1];
      assert.ok(card.includes('aria-label="'+add.replace('{0}',idea.title)+'"'),locale);
      assert.ok(card.includes(idea.why),locale);
    }
  }finally{setAppLocale('ko');}
});

test('유니코드 이름은 정규화해 검색하고 CJK IME에서 확정한 이름만 삽입한다',()=>{
  for(const name of ['田中', '简体', '臺灣', 'Élodie', 'Iñaki', 'E\u0301lodie', '\u{20000}'.repeat(24), 'किरण']){
    assert.equal(isRoomMemberName(name),true,name);
  }
  for(const name of ['\u{20000}'.repeat(25), '\u0301Elodie', 'agent', 'Codex', 'OWNER', '@田中', '田中\u200d', '名前🙂']){
    assert.equal(isRoomMemberName(name),false,name);
  }
  const self={id:'owner',name:'소유자'};
  const room:RoomState={self,owner:true,enabled:true,members:[self,{id:'jp',name:'田中'},{id:'zh',name:'小林'},{id:'fr',name:'Élodie'}]};
  assert.deepEqual(mentionOptions(room,'e\u0301lo').map(({name})=>name),['Élodie']);
  for(const [before,after,name] of [['たな','田','田中'],['xiao','小','小林']]){
    const typed='@'+before+'資料';
    const committed='@'+after+'資料';
    const boundaries=trackMentionBoundaries({value:typed,start:1,end:1+before.length},committed,1+after.length,[{start:0,end:1+before.length}]);
    const caret=1+after.length;
    const match=findMention(committed,caret,caret,boundaries)!;
    assert.deepEqual(mentionOptions(room,match.query).map(option=>option.name),[name]);
    assert.equal(mentionKeyAction({key:'Enter',isComposing:true},'results',true),'composition');
    assert.equal(mentionKeyAction({key:'Enter',keyCode:229},'closed',true),'composition');
    assert.equal(mentionKeyAction({key:'Enter'},'results',true),'select');
    assert.equal(replaceMention(committed,match,name).value,'@'+name+' 資料');
  }
});

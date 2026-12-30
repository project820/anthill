import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import release from '../package.json' with {type:'json'};
import { renderToStaticMarkup } from 'react-dom/server';
import { applyOps, appLocales, normalizeNode, tr, type FlowDoc } from '@aflow/core';
import { guideSteps, sampleSteps, topicId, writeId, checkId } from './guideSteps.ts';
import { setAppLocale } from './i18n.ts';
import { IntroPage } from './intro/Page.tsx';
import { commandControl, usesCommands } from './submarineCommands.ts';

test('소개는 7개 언어로 렌더하고 설치 명령과 언어 선택을 유지한다', () => {
  try {
    for (const locale of appLocales) {
      setAppLocale(locale);
      const html = renderToStaticMarkup(createElement(IntroPage, { stage: null }));
      assert.ok(html.includes(tr(locale, '말하면서 그리고, 그린 대로 실행합니다')), locale);
      assert.ok(html.includes(tr(locale, '{0}에서 새로워진 것', release.version.split('.').slice(0, 2).join('.'))), locale);
      assert.ok(html.includes(tr(locale, '읽는 언어와 말하는 언어 고르기')), locale);
      assert.ok(html.includes(tr(locale, '자동화마다 결과물 언어 정하기')), locale);
      assert.ok(html.includes(tr(locale, '내 언어로 안내서 읽기')), locale);
      assert.ok(html.includes(tr(locale, '화면과 언어').replaceAll('&', '&amp;')), locale);
      assert.match(html, new RegExp('Anthill '+release.version.replaceAll('.', '\\.')+'</footer>'));
      assert.doesNotMatch(html, /Anthill 1\.0\.0/);
      for (const destination of ['main', 'submarine', 'board', 'news', 'start']) assert.match(html, new RegExp('id="' + destination + '"'));
      assert.ok(html.includes('npm install\nnpm run build\nbin/aflow-deploy'), locale);
      assert.match(html, new RegExp('value="' + locale + '"[^>]* selected'));
      assert.ok(html.includes('/' + locale + '/submarine.webp'), locale);
      assert.ok(html.includes('/' + locale + '/run.webp'), locale);
      for (const name of ['submarine', 'run']) assert.ok(existsSync(new URL('./intro/' + locale + '/' + name + '.webp', import.meta.url)), locale + ': ' + name);
      // The picture shows the practice board, so its description names the same node.
      assert.ok(html.includes(tr(locale, '서점의 특징과 소개 글 쓰기가 끝나고, {0} 노드가 내 답을 기다리는 실행 화면', tr(locale, '내용 확인'))), locale);
      if (usesCommands(locale)) {
        for (const [word, action] of [['저장해','save'], ['응','yes'], ['좋아','yes'], ['멈춰','stop'], ['되돌려 줘','undo']] as const) {
          const example = tr(locale, word);
          assert.equal(commandControl(example, locale), action, locale + ': ' + word);
          // A reply to a clarification is not an explicit request to save the proposal.
          assert.equal(html.includes('<q>' + example + '</q>'), action !== 'yes', locale + ': ' + word);
        }
      }
    }
  } finally { setAppLocale('ko'); }
});

test('따라 해보기의 실제 노드명과 단축키는 언어를 바꿔도 연결되고 저장값은 원문을 유지한다', () => {
  const doc:FlowDoc={
    flow:{id:'practice',title:'연습',layout:'LR',rev:1,created_at:'',updated_at:'',mode:'concept',arrange:'free'},
    nodes:[normalizeNode({id:topicId,title:'작성자가 고친 제목',kind:'draft'})],edges:[],
  };
  const add = guideSteps.find(step => step.id === 'add')!;
  try {
    for (const locale of appLocales) {
      setAppLocale(locale);
      assert.equal(typeof add.body, 'function');
      const body = typeof add.body === 'function' ? add.body(doc) : add.body;
      assert.match(body, /작성자가 고친 제목/);
      assert.match(body, /\*\*Tab\*\*/);
      const menuLabels = [
        ['compose', tr(locale,'구성하기')],
        ['comment', tr(locale,'주석 등록')],
        ['comment', tr(locale,'{0} 답변 요청','Codex')],
        ['history', tr(locale,'앞뒤 노드')],
        ['history', tr(locale,'수정 이력')],
      ] as const;
      for (const [id,label] of menuLabels) {
        const step = guideSteps.find(step => step.id === id)!;
        assert.ok(typeof step.body === 'function' && step.body(doc).includes(label), locale + ': ' + id);
      }
      const practiced = applyOps(doc,sampleSteps(doc));
      assert.equal(practiced.nodes.find(node => node.id === topicId)?.title, '작성자가 고친 제목');
      assert.equal(practiced.nodes.find(node => node.id === writeId)?.title, tr(locale,'소개 글 쓰기'));
      assert.deepEqual(practiced.nodes.find(node => node.id === checkId)?.outputs?.map(port => [port.id, port.when]), [['p_yes','approved'],['p_no','rejected']]);
    }
  } finally { setAppLocale('ko'); }
});

test('자동화 알림과 실습의 단축키는 실제 컨트롤에 연결되어 있다', () => {
  const source = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
  assert.match(source('./Automations.tsx'), /setAlerts\(!alerts\).*ui\('알림'\)/);
  assert.match(source('./PushSetting.tsx'), /role="switch" aria-label=\{ui\('이 기기에서 알림 받기'\)\}/);
  assert.match(source('./main.tsx'), /id=\{tab \+ '-panel'\}/);
  assert.match(source('./CommentComposer.tsx'), /type="submit" className="primary"[^]*?ui\(busy\?'등록 중':'주석 등록'\)/);
  assert.match(source('./RunGoal.tsx'), /className="goal-actions"[^]*?ask\('plan'\)[^]*?ui\("구성하기"\)/);
  assert.match(source('./Runs.tsx'), /className="approval-card"[^]*?decide\('approved'/);
  const canvas=source('./Canvas.tsx');
  for (const key of ['Tab','Enter','F2']) assert.ok(canvas.includes("event.key === '"+key+"'")||canvas.includes("'"+key+"'"));
});

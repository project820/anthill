import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appLocales, tr, type AppLocale } from '@aflow/core';
import { getAppLocale, setAppLocale } from './i18n.ts';
import { quickNodeInput, quickNodeRequest } from './quickInput.ts';

const title = 'Anthill CRM {0}';
const samples: Record<AppLocale, { alias: string; empty: string; named: string; integration: string; reject: string[] }> = {
  ko: {
    alias: '/노드', empty: '노드 하나 추가해 줘!', named: '“Anthill CRM {0}” 노드 추가', integration: '노드 하나 추가하고 거기에 “Anthill CRM {0}” 연동해 줘.',
    reject: ['노드 추가하지 마', '노드 추가를 취소해 줘', '검토 노드 두 개 추가해 줘', '검토 노드랑 승인 노드 추가해 줘', '승인 단계 다음에 알림 보내는 노드를 넣어 줘', '먼저 메일 보내고 검토 노드 추가해 줘'],
  },
  en: {
    alias: '/node', empty: 'Please add one node.', named: 'Add a node named “Anthill CRM {0}”', integration: 'Add an integration node for “Anthill CRM {0}”.',
    reject: ['Do not add a node', 'Cancel adding a node', 'Add two review nodes', 'Add a review and approval node', 'Add a notification node after approval', 'Add a node and send an email', 'Add a node called Review then approve', 'Add a node with no name', 'Add a node?'],
  },
  ja: {
    alias: '/ノード', empty: 'ノードを1つ追加して。', named: '「Anthill CRM {0}」というノードを追加してください。', integration: '「Anthill CRM {0}」の連携ノードを追加して。',
    reject: ['ノードを追加しないで', 'ノードの追加をキャンセルして', 'ノードを2つ追加して', 'レビューと承認のノードを追加して', '承認の後に通知を送るノードを追加して', '追加の前に確認して', 'ノードを追加してもいいですか？', 'ノードを追加する'],
  },
  'zh-Hans': {
    alias: '/节点', empty: '请添加一个节点。', named: '添加一个名为“Anthill CRM {0}”的节点', integration: '为“Anthill CRM {0}”添加一个集成节点。',
    reject: ['不要添加节点', '取消添加节点', '添加两个审核节点', '添加审核和批准节点', '在批准后添加一个发送通知的节点', '添加节点并发送邮件', '添加一个节点？'],
  },
  'zh-Hant': {
    alias: '/節點', empty: '請新增一個節點。', named: '建立一個名為「Anthill CRM {0}」的節點', integration: '新增一個「Anthill CRM {0}」整合節點。',
    reject: ['不要新增節點', '取消新增節點', '新增兩個審閱節點', '新增審閱與核准節點', '在核准後新增一個傳送通知的節點', '新增節點之後傳送郵件', '新增一個節點？'],
  },
  es: {
    alias: '/nodo', empty: 'Añade un nodo.', named: 'Añade un nodo llamado «Anthill CRM {0}».', integration: 'Añade un nodo de integración para «Anthill CRM {0}».',
    reject: ['No añadas un nodo', 'Cancela la creación de un nodo', 'Añade dos nodos', 'Añade un nodo de revisión y aprobación', 'Añade un nodo de aviso después de la aprobación', 'Añade un nodo y envía un correo', '¿Añades un nodo?'],
  },
  fr: {
    alias: '/nœud', empty: 'Ajoute un nœud.', named: 'Ajoute un nœud nommé « Anthill CRM {0} ».', integration: 'Ajoute un nœud d’intégration pour « Anthill CRM {0} ».',
    reject: ['N’ajoute pas de nœud', 'Annule l’ajout du nœud', 'Ajoute deux nœuds', 'Ajoute un nœud de révision et de validation', 'Ajoute un nœud de notification après l’approbation', 'Ajoute un nœud puis envoie un e-mail', 'Ajoute un nœud ?'],
  },
};

test('7개 표기의 명시적인 단일 노드·연동 추가와 명령 별칭을 읽는다', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  for (const locale of appLocales) {
    const sample = samples[locale];
    setAppLocale(locale);
    assert.deepEqual(quickNodeInput(sample.empty,'chat'), {kind:'add'}, sample.empty);
    const commandHint = tr(locale,'명령에 노드 이름 하나를 적어 주세요. 예) /노드 검토');
    const command = /\/\S+\s+\S+$/u.exec(commandHint)?.[0];
    assert.ok(command);
    assert.equal(command.split(/\s+/u)[0],sample.alias);
    assert.equal(quickNodeInput(command,'chat')?.kind,'add');
    assert.deepEqual(quickNodeInput(sample.named,'chat'), {kind:'add',title}, sample.named);
    const add = quickNodeInput(sample.integration,'chat');
    const generated = tr(locale,'{0} 연동',title);
    if (locale !== 'ko') assert.notEqual(generated, title+' 연동');
    assert.deepEqual(add, {kind:'add',title:generated}, sample.integration);
    for (const mode of ['draft','tidy','chat'] as const) {
      assert.deepEqual(quickNodeInput(sample.alias,mode), {kind:'add'});
      assert.deepEqual(quickNodeInput(sample.alias+' “'+title+'”',mode), {kind:'add',title});
      assert.equal(quickNodeInput(sample.alias+'s',mode), null);
      if (mode !== 'chat') assert.equal(quickNodeInput(sample.integration,mode), null);
    }
  }
  assert.deepEqual(quickNodeInput('/NOEUD « Révision »','chat'), {kind:'add',title:'Révision'});
});

test('취소·부정·복수·후속 작업과 AI 예시는 일반 요청으로 남긴다', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  for (const locale of appLocales) {
    setAppLocale(locale);
    const sample = samples[locale];
    const example = tr(locale,'예: 승인 단계 다음에 알림 보내는 노드를 넣어 줘');
    for (const phrase of [...sample.reject, example.replace(/^[^:：]*[:：]\s*/u,''), sample.empty+'\n'+sample.named, '“'+sample.empty+'”']) {
      assert.equal(quickNodeInput(phrase,'chat'), null, phrase);
    }
    assert.deepEqual(quickNodeInput(sample.alias+' a, b','chat'), {kind:'invalid-command'});
  }
});

test('생성 이름만 앱 언어를 따르고 원문·연동 값과 API 필드는 유지된다', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  setAppLocale('fr');
  const integration = quickNodeInput(samples.en.integration,'chat');
  assert.ok(integration?.kind === 'add');
  assert.deepEqual(quickNodeRequest({id:'fixture-board',rev:7}, integration, 'selected'), {
    flow_id:'fixture-board',base_rev:7,title:'Intégrer Anthill CRM {0}',anchor:'selected',agent:'manual',
  });
  assert.deepEqual(quickNodeInput('“取消訂單” 노드 추가','chat'),{kind:'add',title:'取消訂單'});
});

test('영어 UI에서도 연동 표현으로 끝나는 중국어 명시 이름을 보존한다', async t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  setAppLocale('en');
  for (const [input, title] of [
    ['添加一个名为数据集成节点', '数据集成'],
    ['新增一個名為資料整合節點', '資料整合'],
  ]) {
    await t.test(input, () => assert.deepEqual(quickNodeInput(input, 'chat'), { kind: 'add', title }));
  }
  assert.deepEqual(quickNodeInput('添加一个数据集成节点', 'chat'), { kind: 'add', title: 'Connect 数据' });
  assert.equal(quickNodeInput('不要添加一个名为数据集成节点', 'chat'), null);
  assert.equal(quickNodeInput('新增一個名為資料整合並執行另一個節點', 'chat'), null);
});

test('새 노드라는 일반 표현은 이름이 없는 노드 하나로 처리한다', () => {
  for(const input of ['새 노드 추가','Add a new node','新しいノードを追加して','添加一个新节点',
    '建立一個新節點','Añade un nuevo nodo','Ajoute un nouveau nœud']){
    assert.deepEqual(quickNodeInput(input,'chat'),{kind:'add'},input);
  }
});

test('/노드 뒤에 적은 말은 영어나 숫자, 기호가 섞여도 이름이다', () => {
  for (const name of ['R&D', 'A+B 테스트', '2026', 'Run report', 'Next step', 'All hands', 'for QA', 'no show', 'If this', '먼저 결제', '검수', '슬랙 연동']) {
    assert.deepEqual(quickNodeInput('/노드 ' + name, 'chat'), { kind: 'add', title: name }, name);
  }
  assert.deepEqual(quickNodeInput('R&D 노드 추가해 줘', 'chat'), { kind: 'add', title: 'R&D' });
  assert.equal(quickNodeInput('3 노드 추가', 'chat'), null);
  for (const said of ['검수 다음에 포장', '검수하고 포장 추가해 줘', '검수 노드 두 개', 'a, b']) assert.deepEqual(quickNodeInput('/노드 ' + said, 'chat'), { kind: 'invalid-command' }, said);
});

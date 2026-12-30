import {test} from 'node:test';
import assert from 'node:assert/strict';
import {getAppLocale,setAppLocale} from './i18n.ts';
import {effortLabels} from './harness.tsx';
import {agentIs,favoritesOf,modelName,offProxy,offeredModels,sameModel} from './modelChoice.ts';

const list=(...ids:string[])=>({models:ids.map(id=>({id}))});
const catalog={efforts:[],harnesses:{codex:list('gpt-6.3-astra','gpt-6.3-astra--fast','anthropic/claude-opus-5-6','xai/grok-4.7'),claude:list('opus','sonnet')}};

test('두 CLI의 모델을 사람이 읽는 이름으로 보여 주고, 빠른 등급은 숨긴다',()=>{
  assert.deepEqual(offeredModels(catalog).map(m=>[m.agent,m.name]),[['codex','GPT‑6.3 Astra'],['codex','Claude Opus 5.6'],['codex','Grok 4.7'],
    ['claude','Claude Opus'],['claude','Claude Sonnet']]);
  assert.equal(modelName('','claude'),'Claude 기본 모델');
});
test('별표한 모델만 앞에 놓고, 지금 없는 모델은 뺀다',()=>{
  const offered=offeredModels(catalog);
  assert.deepEqual(favoritesOf(offered,[{agent:'claude',model:'sonnet'},{agent:'codex',model:'gone'}]).map(m=>m.id),['sonnet']);
  assert.ok(!sameModel({agent:'codex',model:'opus'},{agent:'claude',model:'opus'}));
  assert.deepEqual(favoritesOf(offered,[]),[]);
  assert.equal(favoritesOf(offered)[0].id,'gpt-6.3-astra');
});
test('CLI로 연결하면 각 프로그램의 모델만 보이고, OpenCodex 모델을 고른 단계는 그렇다고 알린다',()=>{
  const cli={efforts:[],gateway:'cli' as const,harnesses:{codex:{...list('gpt-6.3-astra','gpt-6-luna'),source:'cli',installed:true},claude:{...list('opus','sonnet'),installed:true},grok:{...list('grok-4.7','grok-4.6'),installed:true}}};
  const offered=offeredModels(cli);
  assert.deepEqual(offered.filter(m=>m.agent==='grok').map(m=>m.name),['Grok 4.7','Grok 4.6']);
  assert.equal(favoritesOf(offered).at(-1)!.id,'grok-4.7');
  assert.ok(!favoritesOf(offered,[{agent:'claude',model:'opus'}]).some(m=>m.agent==='grok'));
  assert.ok(offProxy(cli,{agent:'codex',model:'xai/grok-4.7'})&&offProxy(cli,{agent:'codex',model:'gpt-6.3-astra--fast'}));
  assert.ok(!offProxy(cli,{agent:'codex',model:'gpt-6.3-astra'})&&!offProxy(cli,{agent:'grok',model:'grok-4.7'})&&!offProxy(cli,{agent:'codex',model:null}));
  assert.ok(!offProxy({...cli,harnesses:{...cli.harnesses,codex:{...cli.harnesses.codex,source:'opencodex'}}},{agent:'codex',model:'xai/grok-4.7'}));
  assert.deepEqual([agentIs('grok'),agentIs('codex')],['Grok이','Codex가']);
});

test('모델·추론 표시는 언어를 따르고 모델 ID와 이름 원문을 그대로 쓴다', t=>{
  const previous=getAppLocale();
  t.after(()=>setAppLocale(previous));
  const id='provider/한국어-모델';
  const label='검토 모델 {0}';
  const model={efforts:['high'],harnesses:{codex:{models:[{id,label}],installed:true}}};
  const saved=[{agent:'codex' as const,model:id}];
  for(const [locale, effort, modelDefault] of [['ko','높음','Claude 기본 모델'],['en','High','Claude default model'],
    ['ja','高','Claude の既定モデル'],['zh-Hans','高','Claude 默认模型'],['zh-Hant','高','Claude 預設模型'],
    ['es','Alto','Modelo predeterminado de Claude'],['fr','Élevé','Modèle par défaut de Claude']] as const){
    setAppLocale(locale);
    assert.equal(effortLabels.high,effort);
    assert.equal(agentIs('manual'),'열어 둔 대화가');
    assert.equal(modelName(null,'claude'),modelDefault);
    assert.equal(modelName(id,'codex'),'한국어-모델');
    assert.deepEqual(favoritesOf(offeredModels(model),saved),[{agent:'codex',id,name:label}]);
  }
});

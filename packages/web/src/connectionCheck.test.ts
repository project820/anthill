import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { appLocales, tr, type AgentConnection, type Connections } from '@aflow/core';
import setup from '../../core/src/locales/setup.ts';
import { Command, ConnectionCheck, connectionRows, reachText } from './ConnectionCheck.tsx';
import { getAppLocale, setAppLocale } from './i18n.ts';

const ready: AgentConnection = { installed:true, signedIn:true, tools:'ready' };
const idle = {...ready, signedIn:false as const, tools:'none' as const};
const found: Connections = {
  codex:ready, claude:idle, grok:{ installed:false, ready:false },
  models:{codex:1_024,claude:0,grok:0},proxy:{ready:false,models:0,grok:false,address:'http://127.0.0.1:9090'},
};
const failure = () => Promise.reject(new Error('An API or registration call is unexpected'));

test('연결 안내는 7개 표기로 바뀌고 명령·주소·상태 값은 보존한다', t => {
  const previous = getAppLocale();
  t.after(() => setAppLocale(previous));
  const tones = ['good','todo','off','off'];
  const command = 'PATH="$HOME/.local/bin:$PATH" claude auth login';
  const labelKey = '프로그램의 상태를 확인하고 있습니다.';
  for (const locale of appLocales) {
    setAppLocale(locale);
    const [codex,claude,grok,proxy] = connectionRows(found);
    assert.deepEqual([codex.tone,claude.tone,grok.tone,proxy.tone],tones);
    assert.deepEqual([codex.name,claude.name,grok.name,proxy.name],['Codex','Claude Code','Grok','OpenCodex']);
    assert.ok(codex.state.includes(new Intl.NumberFormat(locale).format(1_024)));
    assert.equal(claude.next?.command,command);
    assert.equal(proxy.next?.command,'npm install -g @bitkyc08/opencodex && ocx start');
    assert.ok(proxy.next?.say.includes(found.proxy.address!));
    assert.equal(reachText(idle).add,true);
    assert.equal(reachText(idle,true).byHand,true);
    assert.equal(reachText({...ready,tools:'stale'}).remove,true);
    assert.ok(reachText({...ready,tools:'off'}).text.includes('agentic-flow'));
    const render = renderToStaticMarkup(createElement(ConnectionCheck,{api:{connections:failure,connectTools:failure}}));
    const message = tr(locale,labelKey);
    if (locale !== 'ko') assert.equal(message,setup[labelKey][appLocales.indexOf(locale)-1]);
    assert.ok(render.includes(message));
    const copy = renderToStaticMarkup(createElement(Command,{text:'codex login'}));
    assert.ok(copy.includes('<code>codex login</code>'));
    assert.ok(copy.includes('aria-label="'+tr(locale,'{0} 복사','codex login')+'"'));
  }
});

test('설정 언어팩의 치환자와 여섯 표기 수를 검증한다', () => {
  const values = (s:string) => [...s.matchAll(/\{\d+\}/g)].map(m=>m[0]).sort();
  for(const [source,row] of Object.entries(setup)){
    assert.equal(row.length,6,source);
    for(const text of row){
      assert.ok(text.trim() && text !== source, source);
      assert.deepEqual(values(text),values(source),source);
    }
  }
});

import { sampleContactFlow } from '../../core/src/sample.fixture.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { type ClientMsg, type Op, type ServerMsg } from '@aflow/core';
import type { Api, Identity } from './api.ts';
import { setAppLocale } from './i18n.ts';
import { editRecovery, useRealtime } from './realtime.ts';

test('owner recovery retains typed node additions and discards default titles', () => {
  const ops: Op[] = ['새 노드', '새 모듈', '새 그룹', '첫 항목', '담당 노드', '', '직접 쓴 담당'].map((title, i) =>
    ({ op: 'node.add', node: { id: String(i), title } }));
  for (const editor of [false, true]) {
    assert.deepEqual(editRecovery(sampleContactFlow(), ops, editor).drafts, ['직접 쓴 담당']);
  }
});

for (const editor of [true, false]) {
  test(editor ? 'editor rejection localizes the hold prefix and preserves the server detail' :
    'HTTP load errors preserve detail that matches a UI translation', async t => {
    const doc = sampleContactFlow();
    const identity: Identity = { actor: '봄', token: 'fixture', editor };
    const original = '보류';
    const sent: ClientMsg[] = [];
    let socket: Socket;
    class Socket {
      static OPEN = 1;
      readyState = Socket.OPEN;
      onmessage?: (event: {data: string}) => void;
      constructor() { socket = this; }
      send(data: string) { sent.push(JSON.parse(data)); }
      receive(message: ServerMsg) { this.onmessage?.({data: JSON.stringify(message)}); }
      close() {}
    }
    const page = Object.assign(new EventTarget(), {nodeType: 9, activeElement: null});
    const host = Object.assign(new EventTarget(), {document: page, HTMLIFrameElement: class {}, setTimeout, clearTimeout});
    const element = Object.assign(new EventTarget(), {
      nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: page,
    });
    for (const [key, value] of Object.entries({
      window: host, document: page, location: {href: 'http://localhost/'}, WebSocket: Socket, IS_REACT_ACT_ENVIRONMENT: true,
    })) {
      const before = Object.getOwnPropertyDescriptor(globalThis, key);
      Object.defineProperty(globalThis, key, {value, configurable: true});
      t.after(() => { if (before) Object.defineProperty(globalThis, key, before); else Reflect.deleteProperty(globalThis, key); });
    }
    const api = {
      room: async () => ({enabled: false}),
      listRuns: async () => { throw new Error(original); },
    } as unknown as Api;
    let board: ReturnType<typeof useRealtime>;
    function Probe() {
      board = useRealtime(doc.flow.id, api, identity);
      return null;
    }
    const root = createRoot(element as unknown as HTMLElement);
    try {
      setAppLocale('en');
      await act(async () => { root.render(createElement(Probe)); });
      await act(async () => { socket.receive({type:'snapshot', doc, threads:[]}); });
      if (editor) {
        await act(async () => {
          assert.equal(board.edit([{op:'node.update', id:doc.nodes[0].id, set:{title:original}}]), true);
        });
        const batch = sent.find(message => message.type === 'ops');
        assert.ok(batch);
        assert.equal(batch.locale, 'en');
        await act(async () => {
          socket.receive({type:'ops_rejected', client_seq:batch.client_seq, error:original});
        });
        assert.equal(board!.syncError, 'This edit and subsequent changes are on hold. 보류');
        assert.deepEqual(board!.titleDrafts, [original]);
        assert.equal(board!.pendingCount, 0);
        assert.equal(board!.doc?.nodes[0].title, doc.nodes[0].title);
        await act(async () => { setAppLocale('fr'); });
        assert.equal(board!.syncError, 'Cette modification et les suivantes sont mises en attente. 보류');
      } else {
        assert.equal(board!.syncError, original);
      }
    } finally {
      await act(async () => { root.unmount(); });
      setAppLocale('ko');
    }
  });
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FlowDoc, ServerMsg } from '@aflow/core';
import { sampleContactFlow } from '../../core/src/sample.fixture.ts';
import { Changes, CodexFollows, notice } from './follow.ts';

const title = (rev:number, title:string, from?:'screen'|'guest'|'program', talk?:string): ServerMsg => ({
  type:'ops', rev, from, talk, actor:'x', ops:[{op:'node.update',id:'start',set:{title}}],
});
const initial = (doc:FlowDoc=sampleContactFlow(), visit=1): ServerMsg => ({type:'snapshot',doc,threads:[],visit});

test('C2 debounce and undo', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const lines:string[] = [], changes = new Changes(line => lines.push(line));
  changes.accept(initial());
  for(let i=1;i<=5;i++) { changes.accept(title(i,'edit'+i,'screen')); t.mock.timers.tick(1000); }
  t.mock.timers.tick(3999);
  assert.equal(lines.length,0);
  t.mock.timers.tick(1);
  assert.equal(lines.length,1);
  changes.accept(title(6,'other'));
  changes.accept(title(7,'edit5'));
  t.mock.timers.tick(5000);
  assert.equal(lines.length,1);
  for(let i=8;i<23;i++) { changes.accept(title(i,'edit'+i,'screen')); t.mock.timers.tick(4000); }
  assert.equal(lines.length,2);
  t.mock.timers.tick(5000);
  assert.equal(lines.length,2);
});

test('C3 two quiet conversations', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const lines:string[] = [], watchers = [1,2].map(() => new Changes(line => lines.push(line)));
  for (const w of watchers) {
    w.accept(initial());
    w.accept(title(1,'one','program','codex:one'));
    w.accept(title(2,'two','program','codex:two'));
    w.accept(title(3,'three','guest'));
    w.accept({type:'ops',rev:4,actor:'x',from:'screen',ops:[{op:'node.update',id:'start',set:{color:'red'}}]});
  }
  t.mock.timers.tick(60000);
  assert.deepEqual(lines,[]);
  for (const w of watchers) {
    w.accept(title(5,'four','screen'));
    w.accept({type:'ops',rev:6,actor:'x',from:'program',ops:[{op:'node.update',id:'end',set:{title:'hidden'}}]});
  }
  t.mock.timers.tick(5000);
  assert.equal(lines.length,2);
  for (const line of lines) { assert.match(line,/start/); assert.doesNotMatch(line,/\bend\b/); }
});

test('what was missed still says who made it', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const lines:string[] = [], changes = new Changes(line => lines.push(line));
  const at = (rev:number, title:string) => { const doc = sampleContactFlow(); doc.nodes.find(n => n.id==='start')!.title = title; doc.flow.rev = rev; return doc; };
  const back = (doc:FlowDoc, ...missed:ServerMsg[]) => { for (const edit of missed) changes.accept({type:'missed',edits:[edit as any]}); changes.accept(initial(doc)); };
  changes.accept(initial());
  assert.deepEqual(changes.at,{flow:'f_sample',rev:0,visit:1});
  back(at(2,'two'),title(1,'one','program','codex:one'),title(2,'two','guest'));
  t.mock.timers.tick(60000);
  assert.deepEqual(lines,[]);
  back(at(4,'four'),title(3,'three','program'),title(4,'four','screen'));
  assert.equal(lines.length,1);
  // Without the whole account of it, a difference is worth a word.
  back(at(9,'nine'),title(9,'nine','program'));
  assert.equal(lines.length,2);
  // An edit that no longer fits cannot keep the line from coming back.
  back(at(10,'ten'),{type:'ops',rev:10,actor:'x',ops:[{op:'node.update',id:'gone',set:{title:'x'}}]});
  assert.equal(lines.length,3);
});

test('a change is told before the conversation moves on, and the line comes back to where it last was', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const lines:string[] = [], changes = new Changes(line => lines.push(line));
  changes.accept(initial());
  changes.accept(title(1,'one','screen'));
  changes.accept({type:'follow_moved',flow_id:'f_next'});
  assert.equal(lines.length,1);
  assert.match(lines[0],/^f_sample /);
  assert.deepEqual(changes.at,{flow:'f_sample',rev:1,visit:1});
  const next = sampleContactFlow();
  next.flow.id = 'f_next';
  changes.accept(initial(next,2));
  assert.deepEqual(changes.at,{flow:'f_next',rev:0,visit:2});
});

test('C10 private notices', () => {
  const doc = sampleContactFlow();
  const ids = Array.from({length:13},(_,i) => 'item'+i);
  for (const words of [ids,['evil\nmessage'],['safe']]) {
    const line = notice(doc.flow.id,42,{words,added:[],removed:[],settings:[],links:[]});
    assert.match(line,/f_sample.*42.*words.*board_sync/);
    assert.doesNotMatch(line,/evil|\n|message|미팅|대상 인물|item/);
    if (words === ids) assert.match(line,/13/);
    if (words[0] === 'safe') assert.match(line,/safe/);
  }
});

test('Codex queue fails once per conversation', async () => {
  const calls:string[][] = [];
  const follows = new CodexFollows(async argv => { calls.push(argv); return false; });
  assert.deepEqual(await Promise.all([follows.tell('one','first'),follows.tell('one','second')]),[false,false]);
  assert.deepEqual(calls,[['codex','queue','--thread','one','--message','first']]);
  assert.deepEqual(follows.pending('one'),['first','second']);
  assert.deepEqual(follows.pending('one'),[]);
  await follows.tell('two','third');
  assert.equal(calls.length,2);
});

test('Codex follows one board per thread and acknowledges delivery', async t => {
  const original = globalThis.WebSocket, sent: string[][] = [];
  const sockets: MockSocket[] = [];
  class MockSocket {
    readyState = 1;
    sent:any[] = [];
    onopen?: () => void;
    onmessage?: (event:{data:string}) => void;
    constructor() { sockets.push(this); queueMicrotask(() => this.onopen?.()); }
    receive(message:ServerMsg) { this.onmessage?.({data:JSON.stringify(message)}); }
    send(line:string) {
      const msg = JSON.parse(line);
      this.sent.push(msg);
      if (msg.type === 'hello') this.receive(initial());
    }
    close() { this.readyState = 3; }
  }
  globalThis.WebSocket = MockSocket as unknown as typeof WebSocket;
  const follows = new CodexFollows(async argv => { sent.push(argv); return true; });
  t.after(() => { follows.close(); globalThis.WebSocket = original; });
  t.mock.timers.enable({apis:['setTimeout']});
  await follows.start('one','f_sample');
  await follows.start('one','f_sample');
  await follows.start('two','f_sample');
  assert.equal(sockets.length,2);
  for (const ws of sockets) {
    assert.equal(ws.sent[0].follow,true);
    assert.equal(ws.sent[0].observer,true);
    ws.receive(title(1,'PRIVATE','screen'));
  }
  sockets[1].receive({type:'follow_ended'});
  t.mock.timers.tick(5000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sent.length,1);
  assert.deepEqual(sent[0].slice(0,5),['codex','queue','--thread','one','--message']);
  assert.match(sent[0][5],/rev=1.*words=start/);
  assert.doesNotMatch(sent[0][5],/PRIVATE/);
  assert.deepEqual(sockets[0].sent.at(-1),{type:'told',flow_id:'f_sample'});
  // It moves on at once after a change. What is told then is still told of the page it left.
  sockets[0].receive(title(2,'AGAIN','screen'));
  sockets[0].receive({type:'follow_moved',flow_id:'f_next'});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sockets[0].sent.at(-1),{type:'told',flow_id:'f_sample'});
  assert.equal(sockets[0].sent.filter(m => m.type === 'told').length,2);
  // What it has seen it says, so that the server need not keep it.
  assert.deepEqual(sockets[0].sent[1],{type:'seen',visit:1});
});

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as wait } from 'node:timers/promises';
import WebSocket from 'ws';
import { createApp } from './app.ts';
import { confirmedFetch, fakeTouch } from './confirm.fixture.ts';
import { Store } from './store.ts';
import { guestToken, ownerAt } from './session.fixture.ts';
import { Changes } from '../../mcp/src/follow.ts';

const owner = 'fixture', talk = 'claude:test', day = 86400000;
const lost = async (ws:WebSocket) => { const gone = once(ws,'close'); ws.terminate(); await gone; await wait(20); };
async function fixture(t: TestContext) {
  const dataDir = await mkdtemp(join(tmpdir(), 'sketch-')), fake = join(dataDir, 'missing');
  let at = Date.now();
  const start = () => createApp({ touch: fakeTouch, now: () => at, dataDir, projectDir: dataDir, cwd: dataDir, activityHome: dataDir, humanToken: owner,
    mac: {person:async () => 'fixture'}, listModels: async () => [], executables: { codex: fake, claude: fake, grok: fake } });
  let app = start();
  const base = await app.listen(0);
  t.after(async () => { await app.close(); await rm(dataDir, { recursive:true, force:true }); });
  async function api(path: string, body?: unknown, status = 200, label = '', token = owner, method = body === undefined ? 'GET' : 'POST') {
    const response = await confirmedFetch(base + '/api' + path, { method, body: JSON.stringify(body), headers: {
      connection:'close', 'content-type': 'application/json', 'x-human-token': token, ...(label && { 'x-anthill-talk': label }),
    } });
    const data = await response.json();
    assert.equal(response.status, status, path + ' ' + (data.error ?? response.status));
    return data;
  }
  const page = async (title = 'page', sketch = true) => {
    const { doc, url } = await api('/flows', { title, sketch, summary: 'summary', mode:'concept', starter:'blank' }, 200, talk);
    assert.equal(url, base + '/?board=' + doc.flow.id);
    return doc.flow.id as string;
  };
  const del = (path:string) => api(path, undefined, 200, '', owner, 'DELETE');
  async function socket(flow_id:string, token = owner, follow?:string, denied = false, rev?:number, visit?:number) {
    const ws = new WebSocket(base.replace('http','ws') + '/ws');
    t.after(() => ws.terminate());
    const messages: any[] = [];
    ws.on('message', data => messages.push(JSON.parse(String(data))));
    await once(ws, 'open');
    const next = async (type:string) => {
      for (let i=0; i<400; i++) {
        const at = messages.findIndex(message => message.type === type);
        if (at !== -1) return messages.splice(at,1)[0];
        await wait(10);
      }
      assert.fail('Missing ' + type);
    };
    const ready = once(ws, denied ? 'close' : 'message', { signal: AbortSignal.timeout(2000) });
    ws.send(JSON.stringify({type:'hello', actor:'fixture', flow_id, token, ...(follow && { observer:true, follow:true, talk:follow, rev, visit })}));
    const [data] = await ready;
    if (denied) assert.equal(data,1008);
    else if (rev !== undefined) return {ws, messages, next};
    else assert.equal(messages[0].type,'snapshot');
    return {ws, messages, next};
  }
  return {base, api, page, socket, del, dataDir, advance: (ms:number) => at+=ms,
    restart: async (edit?:string) => {
      await app.close();
      if (edit) {
        const store = new Store(join(dataDir,'aflow.db'));
        const doc = store.doc(edit)!;
        doc.flow.title = 'OFFLINE';
        doc.flow.rev++;
        store.transaction(() => store.saveDoc(doc));
        store.close();
        await wait(750);
      }
      app = start();
      await app.listen(Number(new URL(base).port));
    }};
}

test('C4 twenty pages', async t => {
  const { api, page, socket, del } = await fixture(t);
  const first = await page('one');
  await api('/follow', {flow_id:first}, 400);
  await api('/follow', {flow_id:first}, 200, talk);
  const a = await socket(first, owner, talk);
  const closed = once(a.ws, 'close');
  const b = await socket(first, owner, talk);
  await closed;
  let last = first;
  for (let i=2; i<=20; i++) {
    last = await page(String(i));
    assert.equal((await b.next('follow_moved')).flow_id, last);
  }
  const {talks} = await api('/flows');
  assert.equal(talks.length, 1);
  assert.equal(talks[0].pages.length,20);
  assert.equal(talks[0].title,'one');
  const screen = await socket(last);
  assert.deepEqual((await screen.next('followers')).followers, [{talk,program:'claude'}]);
  b.ws.send(JSON.stringify({type:'told'}));
  assert.ok((await screen.next('followers')).followers[0].told_at);
  await del('/flows/'+last+'/followers/'+talk);
  await b.next('follow_ended');
  assert.deepEqual((await screen.next('followers')).followers, []);
  await page('seen at once');
  await screen.next('projects_changed');
});

test('C5 keep guards', async t => {
  const { page, api, dataDir } = await fixture(t);
  const id = await page(), flow = '/flows/'+id, automation = { flow_id:id, enabled:false, trigger:{kind:'time',schedule:{every:'week',days:[1],at:'08:00'}} };
  const project = {flow_id:id, path:dataDir};
  await api(flow+'/ops', {ops:[{op:'node.add', node:{id:'work',kind:'agent',agent:'manual',title:'manual'}}]});
  for (const [path, body] of [[flow+'/runs',{}], ['/automations',automation], [flow+'/room',{}], ['/projects',project]] as const)
    assert.equal((await api(path,body,409)).error,'임시 그림입니다. 먼저 ‘보관’을 눌러 주세요.');
  const {created} = await api('/shelf',{action:'create',name:'book'});
  await api('/sketches/'+id+'/keep',{project_id:'missing'},404);
  await api('/sketches/'+id+'/keep',{project_id:created});
  assert.equal((await api('/shelf')).boards[id],created);
  await api('/projects',project);
  const saved = (await api('/automations',automation)).automation;
  // A downgraded app may have set up an automation on a temporary page.
  const db = new DatabaseSync(join(dataDir,'aflow.db'));
  try { db.prepare('UPDATE sketches SET kept_at=NULL WHERE flow_id=?').run(id); } finally { db.close(); }
  for (const suffix of ['', '/run']) assert.equal((await api('/automations/'+saved.id+suffix,{},409)).error,'임시 그림입니다. 먼저 ‘보관’을 눌러 주세요.');
  await api('/sketches/'+id+'/keep',{});
  await api('/automations/'+saved.id,{enabled:false});
  await api(flow+'/runs',{});
  await api(flow+'/room',{});
});

test('a page that a version without sketches put to use is a board', async t => {
  const { page, api, dataDir, restart } = await fixture(t);
  const names = ['timed', 'watched', 'filed', 'pinned', 'folder', 'shared', 'quoted', 'inside', 'left', 'under'] as const, ids = {} as Record<typeof names[number], string>;
  for (const name of names) ids[name] = await page(name);
  for (const name of names) await api('/sketches/'+ids[name]+'/keep',{});
  const host = await page('host', false), quote = (on:string, flow:string) => api('/flows/'+on+'/ops',{ops:[{op:'node.add',node:{id:'quote',kind:'group',title:'quote',link:{flow}}}]});
  await quote(host,ids.quoted); await quote(ids.quoted,ids.inside); await quote(ids.left,ids.under);
  for (const name of ['timed','watched'] as const) await api('/flows/'+ids[name]+'/ops',{ops:[{op:'node.add',node:{id:'work',kind:'agent',agent:'manual',title:'manual'}}]});
  await api('/automations',{flow_id:ids.timed,enabled:false,trigger:{kind:'board',flow_id:ids.watched}});
  const {created} = await api('/shelf',{action:'create',name:'book'});
  await api('/shelf',{action:'move',flow_id:ids.filed,project_id:created});
  await api('/shelf',{action:'pin',flow_id:ids.pinned,pinned:true});
  await api('/projects',{flow_id:ids.folder,path:dataDir});
  await api('/flows/'+ids.shared+'/room',{});
  const read = (sql:string) => { const db = new DatabaseSync(join(dataDir,'aflow.db')); try { return db.prepare(sql).all().map(row => String(row.flow_id)); } finally { db.close(); } };
  read('UPDATE sketches SET kept_at=NULL RETURNING flow_id');
  await restart();
  assert.deepEqual(read('SELECT flow_id FROM sketches WHERE kept_at IS NULL ORDER BY rowid'),[ids.left,ids.under]);
});

test('C6 linked pages', async t => {
  const {page,api,del} = await fixture(t);
  const a = await page('a'), b = await page('b'), c = await page('c',false);
  const quote = (host:string, flow:string) => api('/flows/'+host+'/ops',{ops:[{op:'node.add',node:{id:'g',kind:'group',link:{flow}}}]});
  await quote(a,b);
  assert.equal((await api('/flows')).talks[0].pages.length,2);
  await quote(c,a);
  assert.deepEqual((await api('/flows')).talks,[]);
  const d = await page('d'), e = await page('e');
  await quote(d,e);
  await api('/shelf',{action:'pin',flow_id:d,pinned:true});
  const f = await page('f');
  await api('/shelf',{action:'create',flow_id:f,name:'shelf'});
  const g = await page('g');
  await api('/shelf',{action:'move',flow_id:g,project_id:(await api('/shelf')).projects[0].id});
  const h = await page('h');
  assert.equal((await api('/flows')).talks[0].title,'h');
  await del('/talks/'+encodeURIComponent(talk)+'?pages='+[a,h].join());
  for (const id of [a,b,c,d,e,f,g]) await api('/flows/'+id);
  await api('/flows/'+h,undefined,404);
});

test('only the pages that were shown are deleted', async t => {
  const {page,api,del} = await fixture(t);
  const a = await page('a'), b = await page('b'), path = '/talks/'+encodeURIComponent(talk);
  const late = await page('late');
  await api(path,undefined,400,'',owner,'DELETE');
  await del(path+'?pages='+[a,b].join());
  assert.deepEqual((await api('/flows')).talks[0].pages.map((p:any) => p.flow_id),[late]);
  for (const id of [a,b]) await api('/flows/'+id,undefined,404);
});

test('a quoted page leaves the notebook on every open screen', async t => {
  const {page,api,socket,base} = await fixture(t);
  const a = await page('a'), c = await page('c',false);
  const screen = await socket(a,(await ownerAt(base))['x-human-token']);
  screen.messages.length = 0;
  await api('/flows/'+c+'/ops',{ops:[{op:'node.add',node:{id:'g',kind:'group',link:{flow:a}}}]});
  await screen.next('projects_changed');
  assert.deepEqual((await api('/flows')).talks,[]);
});

test('a conversation that lost its line comes back to what it missed', async t => {
  const {page,api,socket,del} = await fixture(t);
  const a = await page('a');
  await api('/follow',{flow_id:a},200,talk);
  const first = await socket(a,owner,talk);
  const {visit} = await first.next('snapshot');
  await api('/flows/'+a+'/ops',{ops:[{op:'flow.update',set:{title:'seen'}}]},200,'codex:other');
  const {rev} = await first.next('ops');
  await lost(first.ws);
  // A program that writes a lot is still not the person.
  for (let i=1; i<=501; i++) await api('/flows/'+a+'/ops',{ops:[{op:'flow.update',set:{title:'program '+i}}]},200,'codex:other');
  const back = await socket(a,owner,talk,false,rev,visit), parts = [await back.next('missed'),await back.next('missed')];
  assert.deepEqual(parts.map(part => part.edits.length),[500,1]);
  assert.deepEqual(parts.flatMap(part => part.edits).map((m:any) => [m.rev,m.from,m.talk]),Array.from({length:501},(_,i) => [rev+1+i,'program','codex:other']));
  // A page drawn meanwhile is the one to look at.
  await lost(back.ws);
  const b = await page('b');
  const moved = await socket(a,owner,talk,false,rev+501,visit);
  assert.equal((await moved.next('snapshot')).doc.flow.id,a);
  assert.equal((await moved.next('follow_moved')).flow_id,b);
  assert.equal((await moved.next('snapshot')).doc.flow.id,b);
  assert.ok(!moved.messages.some(m => m.type === 'missed'));
  // Told to stop meanwhile, it stops when it is back, and starts again only when asked.
  await lost(moved.ws);
  await del('/flows/'+b+'/followers/'+talk);
  const stopped = await socket(b,owner,talk,false,0);
  await stopped.next('follow_ended');
  assert.ok(!stopped.messages.some(m => m.type === 'snapshot'));
  await api('/follow',{flow_id:b},200,talk);
  assert.equal((await (await socket(b,owner,talk,false,0)).next('snapshot')).doc.flow.id,b);
});

/** A conversation that follows, with a line that is only there now and then. */
async function listener({page,api,socket}: Awaited<ReturnType<typeof fixture>>) {
  const a = await page('a'), lines:string[] = [], changes = new Changes((line,flow) => { lines.push(flow); assert.ok(line.startsWith(flow+' ')); });
  return {a, lines, changes,
    go: (id:string) => api('/follow',{flow_id:id},200,talk),
    edit: async (id:string, title:string, label = '') => {
      if (label) return api('/flows/'+id+'/ops',{ops:[{op:'flow.update',set:{title}}]},200,label);
      const screen = await socket(id);
      screen.ws.send(JSON.stringify({type:'ops',client_seq:1,ops:[{op:'flow.update',set:{title}}]}));
      await screen.next('ops');
      await lost(screen.ws);
    },
    /** The line comes back, and is lost again after some of what is sent. */
    back: async (heard = Infinity) => {
      const {flow,rev,visit} = changes.at ?? {flow:a};
      const line = await socket(flow,owner,talk,false,rev,visit);
      await wait(50);
      for (const message of line.messages.slice(0,heard)) changes.accept(message);
      changes.pause();
      await lost(line.ws);
    },
  };
}

test('a conversation that moved on while its line was down hears what it would have heard', async t => {
  const f = await fixture(t), {page,del,restart} = f, {a,lines,changes,go,edit,back} = await listener(f);
  await go(a);
  await back();
  assert.deepEqual(lines,[]);
  // The person changes a page, the conversation draws another, the person changes that as well, and there is a third.
  await edit(a,'mine');
  const b = await page('b');
  await edit(b,'program','codex:other');
  await edit(b,'mine too');
  const c = await page('c');
  await edit(c,'program','codex:other');
  await edit(b,'nobody is looking');
  await back();
  assert.deepEqual(lines,[a,b]);
  assert.deepEqual([changes.at!.flow,changes.at!.rev],[c,1]);
  // What was heard is not told again, and a page that is gone is passed over.
  await back();
  assert.deepEqual(lines,[a,b]);
  const d = await page('d');
  await edit(d,'gone');
  const e = await page('e');
  await edit(e,'mine');
  await del('/flows/'+d);
  await del('/flows/'+c);
  await back();
  assert.deepEqual(lines,[a,b,e]);
  // Back at the page it was at, and lost again before it saw the one in between.
  lines.length = 0;
  await go(b);
  await edit(b,'in between');
  await go(e);
  await back(2);
  assert.deepEqual(lines,[]);
  await back();
  assert.deepEqual(lines,[b]);
  // Twice at the same page, and lost between the two.
  for (const id of [b,a,b]) await go(id);
  await edit(b,'once');
  await back(7);
  assert.equal(changes.at!.flow,a);
  await back();
  assert.deepEqual(lines,[b,b]);
  // Who made an edit is still known when the server was started anew.
  await edit(b,'program again','codex:other');
  await restart();
  await back();
  assert.deepEqual([lines.length,changes.at!.flow],[2,b]);
  await edit(b,'mine again');
  await restart();
  await back();
  assert.deepEqual(lines,[b,b,b]);
});

test('a damaged page on the way neither ends the watch nor has things told twice', async t => {
  const f = await fixture(t), {page,dataDir} = f, {a,lines,changes,go,edit,back} = await listener(f);
  const damage = (sql:string, id:string) => { const db = new DatabaseSync(join(dataDir,'aflow.db')); assert.ok(db.prepare(sql).run(id).changes); db.close(); };
  await go(a);
  await back();
  await edit(a,'mine');
  await back();
  const b = await page('b');
  await back();
  assert.deepEqual([lines,changes.at!.flow],[[a],b]);
  // It cannot be read when the conversation leaves it.
  damage("UPDATE flow_settings SET json = '{' WHERE flow_id = ?",b);
  const c = await page('c');
  await edit(c,'mine');
  await back();
  assert.deepEqual(lines,[a,c]);
  // The edits cannot be read, but the pages can.
  const d = await page('d');
  await edit(d,'mine');
  const e = await page('e');
  await edit(e,'mine');
  damage("UPDATE oplog SET ops_json = '{' WHERE rev = 1 AND flow_id = ?",d);
  await back();
  assert.deepEqual(lines,[a,c,d,e]);
  // What was written after it left is not even looked at.
  const g = await page('g');
  await edit(g,'program','codex:other');
  const h = await page('h');
  await edit(g,'later');
  damage("UPDATE oplog SET ops_json = '{' WHERE rev = 2 AND flow_id = ?",g);
  await back();
  assert.deepEqual([lines,changes.at!.flow],[[a,c,d,e],h]);
});

test('the server lets go of the pages a conversation has seen, and of the oldest it has not', async t => {
  const {page,api,socket} = await fixture(t), ids = [await page('0')];
  const moves = (line:{messages:any[]}) => line.messages.filter(m => m.type === 'follow_moved').map(m => m.flow_id);
  await api('/follow',{flow_id:ids[0]},200,talk);
  const line = await socket(ids[0],owner,talk), {visit} = await line.next('snapshot');
  for (let i=1; i<=3; i++) ids.push(await page(String(i)));
  await line.next('snapshot');
  const {doc, visit:seen} = await line.next('snapshot');
  assert.equal(doc.flow.id,ids[2]);
  line.ws.send(JSON.stringify({type:'seen',visit:seen}));
  await wait(50);
  await lost(line.ws);
  const back = await socket(ids[0],owner,talk,false,0,visit);
  await wait(50);
  assert.deepEqual(moves(back),ids.slice(2));
  await lost(back.ws);
  for (let i=4; i<=15; i++) ids.push(await page(String(i)));
  const late = await socket(ids[2],owner,talk,false,0,seen);
  await wait(50);
  assert.deepEqual(moves(late),ids.slice(-10));
  // The stay it names is too long ago. What has happened there since is not for it.
  assert.equal(late.messages[0].type,'follow_moved');
});

test('only what was told of the page in view is shown there', async t => {
  const {page,api,socket} = await fixture(t);
  const a = await page('a');
  await api('/follow',{flow_id:a},200,talk);
  const line = await socket(a,owner,talk), b = await page('b'), screen = await socket(b);
  await screen.next('followers');
  line.ws.send(JSON.stringify({type:'told',flow_id:a}));
  line.ws.send(JSON.stringify({type:'told',flow_id:b}));
  assert.ok((await screen.next('followers')).followers[0].told_at);
  await wait(50);
  assert.ok(!screen.messages.some(m => m.type === 'followers'));
});

test('C7 folded, offers and recent', async t => {
  const {page,api,advance,restart,socket} = await fixture(t);
  assert.deepEqual(await api('/offers'), {on:true});
  await api('/offers',{on:false});
  const id = await page();
  const opened = (await api('/flows')).talks[0].opened_at;
  advance(day-1);
  await page();
  assert.equal((await api('/flows')).talks[0].opened_at,opened);
  advance(day*29+1);
  assert.equal((await api('/flows')).talks[0].folded,false);
  advance(1);
  await restart();
  assert.deepEqual(await api('/offers'),{on:false});
  assert.equal((await api('/flows')).talks[0].folded,true);
  await socket(id);
  assert.equal((await api('/flows')).talks[0].folded,false);
  assert.equal((await api('/search?q=page')).boards.length,2);
  const body = {title:'new',sketch:true};
  for(let i=0;i<6;i++) await api('/flows',body,200,'grok:'+i);
  for (const bad of ['', 'bad:id','codex:a:b','claude:'+'a'.repeat(129)]) assert.equal((await api('/flows',body,409,bad)).recent.length,5);
  await api('/flows',{...body,sketch:talk});
  for (const summary of ['a\nb','x'.repeat(201)]) await api('/flows',{...body,summary},400,talk);
});

test('C9 guest isolation', async t => {
  const {page,api,socket} = await fixture(t);
  await page();
  const id = await page('public',false), flow = '/flows/'+id;
  await api(flow+'/room',{});
  const {token} = await api(flow+'/room/members',{name:'guest'});
  assert.equal('talks' in await api('/flows',undefined,200,talk,token),false);
  await api('/follow',{flow_id:id},403,talk,token);
  await socket(id,token,talk,true);
  const guest = await socket(id,token);
  const screen = await socket(id);
  await api('/follow',{flow_id:id},200,talk);
  const watcher = await socket(id,owner,talk);
  await api(flow+'/ops',{ops:[{op:'flow.update',set:{title:'program'}}]},200,talk);
  const change = await watcher.next('ops');
  assert.deepEqual([change.from,change.talk],['program',talk]);
  assert.equal('talk' in await guest.next('ops'),false);
  screen.ws.send(JSON.stringify({type:'ops',client_seq:1,ops:[{op:'flow.update',set:{title:'screen'}}]}));
  assert.equal((await watcher.next('ops')).from,'screen');
  guest.ws.send(JSON.stringify({type:'ops',client_seq:2,require_rev:2,ops:[{op:'node.add',node:{id:'g',kind:'draft',title:'guest'}}]}));
  assert.equal((await watcher.next('ops')).from,'guest');
  assert.equal(guest.messages.some(m => m.type==='followers'),false);
});

test('C8 watch restart and stop', {timeout:20000}, async t => {
  const { spawn } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const {api,page,socket,base,del,dataDir,restart} = await fixture(t);
  const id = await page(), flow = '/flows/'+id;
  const screenToken = (await ownerAt(base))['x-human-token'];
  async function watch() {
    const screen = await socket(id,screenToken);
    const child = spawn(process.execPath,['--import','tsx',fileURLToPath(new URL('../../cli/src/main.ts',import.meta.url)),dataDir,'watch',id,'--talk',talk],
      {env:{...process.env, AFLOW_URL:base, AFLOW_LOCALE:'ko', HOME:dataDir, AFLOW_EDITOR_TOKEN:''}});
    t.after(() => { if (child.exitCode === null) child.kill(); });
    const done = once(child,'exit');
    const lines:string[] = [];
    child.stdout.on('data',bytes => lines.push(String(bytes)));
    await screen.next('followers');
    assert.equal((await screen.next('followers')).followers[0].talk,talk);
    return {done,lines};
  }
  const first = await watch();
  await restart(id);
  const screen = await socket(id,screenToken);
  let list = await screen.next('followers');
  if (!list.followers.length) list = await screen.next('followers');
  assert.equal(list.followers[0].talk,talk);
  for (let i=0; i<100 && !first.lines.length; i++) await wait(10);
  assert.match(first.lines.join(''),/rev=1.*board_sync/);
  assert.doesNotMatch(first.lines.join(''),/OFFLINE/);
  first.lines.length = 0;
  screen.ws.send(JSON.stringify({type:'ops',client_seq:1,ops:[{op:'flow.update',set:{title:'PRIVATE'}}]}));
  await screen.next('ops');
  for (let i=0; i<350 && !first.lines.length; i++) await wait(20);
  assert.match(first.lines.join(''),/board_sync/);
  assert.doesNotMatch(first.lines.join(''),/PRIVATE/);
  await del(flow+'/followers/'+talk);
  assert.equal((await first.done)[0],0);
  await api('/follow',{flow_id:id},200,talk);
  const second = await watch();
  await del(flow);
  assert.equal((await second.done)[0],0);
});


test('signed guests do not wake a watcher', async t => {
  const {api,page,socket,dataDir} = await fixture(t);
  const id = await page('public',false);
  const watch = await socket(id,owner,talk);
  const guest = await socket(id,guestToken(dataDir));
  guest.ws.send(JSON.stringify({type:'ops',client_seq:1,ops:[{op:'flow.update',set:{title:'guest'}}]}));
  assert.equal((await watch.next('ops')).from,'guest');
  await api('/flows/'+id+'/ops',{ops:[{op:'flow.update',set:{title:'program'}}]},200,'broken','');
  const changed = await watch.next('ops');
  assert.equal(changed.from,'program');
  assert.equal(changed.talk,undefined);
});

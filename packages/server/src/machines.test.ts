import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { MACHINE_PROTOCOL, type AutomationDetail, type AutomationView, type FileRef, type FromMachine, type MachinesReply, type RunDetail, type StepPacket, type ToMachine } from '@aflow/core';
import { WebSocket } from 'ws';
import { FileStore } from './files.ts';
import { withLocale } from './language.ts';
import { board, daily, owner, pair, png, rest, until } from './machines.fixture.ts';
import { Machines } from './machines.ts';
import { Store } from './store.ts';

const three = () => board('견적', [{ id: '읽기' }, { id: '확인', kind: 'approval' }, { id: '정리' }]);

test('메모리 연결에서 Mac 형태와 실행 언어 지원을 독립적으로 읽는다', t => {
  const command = t.mock.method(childProcess, 'execFileSync', () => 'Fixture server');
  syncBuiltinESMExports();
  const store = new Store(':memory:');
  const quiet = () => {};
  const machines = new Machines(store, {
    now: () => 0, files: new FileStore('.'), imagesDir: '.', opencodex: () => false,
    onRun: quiet, onDoing: quiet, changed: quiet, came: quiet, onActivity: quiet, allowedOf: () => undefined,
  });
  t.after(() => { machines.close(); store.close(); command.mock.restore(); syncBuiltinESMExports(); });
  const doc = board('fixture', [{ id: 'summary' }]);
  store.saveDoc(doc);
  store.machines.save({ id: 'fixture-mac', name: '資料 Mac {0}', key_hash: 'fixture', instance: null, added_at: '', seen_at: null, said: { form: 'desktop' } });
  machines.setPlace(doc.flow.id, 'fixture-mac', true);
  const address = '100.64.0.1';
  const request = { headers: { 'x-forwarded-for': address } } as unknown as IncomingMessage;
  const mac = () => machines.list(request).machines.find(({ id }) => id === 'fixture-mac');
  function connect(hello: Omit<Extract<FromMachine, { type: 'hello' }>, 'type' | 'protocol' | 'host' | 'runs'>, protocol = MACHINE_PROTOCOL) {
    const messages: ToMachine[] = [];
    const socket = Object.assign(new EventEmitter(), {
      readyState: WebSocket.OPEN, send: (message: string) => messages.push(JSON.parse(message)),
      close: () => socket.emit('close'),
    });
    const entry = machines as unknown as { open(connection: typeof socket, id: string, ip: string): void };
    entry.open(socket, 'fixture-mac', address);
    socket.emit('message', JSON.stringify({ type: 'hello', protocol, host: 'fixture', runs: [], ...hello }), false);
    return { messages, close: socket.close };
  }

  const legacy = connect({ instance: 'old' });
  assert.equal(legacy.messages[0]?.type, 'welcome');
  assert.equal(mac()?.form, 'desktop');
  assert.equal(machines.list(request).here, 'fixture-mac');
  assert.throws(() => withLocale('en', () => machines.create(doc, {}, 'fixture', {})), {
    status: 409, message: 'This Mac runs an older version of Anthill. Update Anthill on this Mac.',
  });
  assert.throws(() => machines.create(doc, {}, 'fixture', { locale: 'ko', automated: true }), { status: 409 });
  assert.equal(machines.create(doc, {}, 'fixture', {}).run.locale, 'ko');
  assert.deepEqual(legacy.messages.map(({ type }) => type), ['welcome', 'start']);
  legacy.close();

  const current = connect({ instance: 'old', form: 'laptop', runLanguage: true });
  assert.equal(current.messages[0]?.type, 'welcome');
  assert.deepEqual([mac()?.name, mac()?.form], ['資料 Mac {0}', 'laptop']);
  assert.equal(withLocale('fr', () => machines.create(doc, {}, 'fixture', {})).run.locale, 'fr');
  machines.create(doc, {}, 'fixture', { locale: 'ja', automated: true });
  assert.deepEqual(current.messages.flatMap(message => message.type === 'start' ? [[message.order.run.locale, message.order.run.automated]] : []),
    [['ko', undefined], ['fr', undefined], ['ja', true]]);
  current.close();

  const refused = connect({ instance: 'other', form: 'cloud' });
  assert.equal(refused.messages[0]?.type, 'refused');
  assert.match(withLocale('en', () => mac()?.problem ?? ''), /Another Mac or data folder.*--new/);
  assert.equal(mac()?.form, 'laptop');

  connect({ instance: 'old' }, MACHINE_PROTOCOL - 1);
  const english = withLocale('en', mac);
  assert.equal(english?.problem, 'This Mac runs an older version of Anthill. Update Anthill on this Mac.');
  assert.equal(english?.problemSource, '이 Mac의 Anthill이 오래됐습니다. 이 Mac에서 업데이트해 주세요.');
  const row = store.machines.get('fixture-mac')!;
  store.machines.save({ ...row, said: { ...row.said, problem: '연결 중' } });
  const external = withLocale('fr', mac);
  assert.equal(external?.problem, '연결 중');
  assert.equal(external?.problemSource, undefined);
  assert.throws(() => withLocale('fr', () => machines.create(doc, {}, 'fixture', {})), {
    status: 409, message: '« 資料 Mac {0} » n’est pas connecté. 연결 중',
  });
});

test('Mac에 맡긴 보드는 그 Mac에서 돌고, 승인과 결과는 서버에서 그대로 보인다', async (t) => {
  const h = await pair(t, [three(), board('뉴스', [{ id: '모으기' }])]);
  await h.comes();
  const before = await h.machines();
  assert.deepEqual([before.machines.map(({ server, online, boards }) => [!!server, online, boards]), before.boards], [[[true, true, 2], [false, true, 0]], {}]);
  await h.gives('견적');
  assert.deepEqual([(await h.machines()).boards, (await h.machines()).machines.map(({ boards }) => boards)], [{ 견적: h.id }, [1, 1]]);
  const begun = await h.run('견적'), { id } = begun.run;
  assert.deepEqual([begun.place?.name, begun.place?.online], ['MacBook', true]);
  await h.ends(id, 'waiting');
  const waiting = await h.look(id), [approval] = waiting.approvals;
  assert.deepEqual([waiting.place, waiting.steps.map(({ node_id, status }) => [node_id, status]).slice(-2)], [{ machine: h.id, name: 'MacBook', online: true }, [['읽기', 'done'], ['확인', 'waiting_approval']]]);
  const { run: decided } = await h.ask<{ run: RunDetail }>('/runs/' + id + '/approvals/확인/decide', { decision: 'approved', args_hash: approval.args_hash, visit: 1, note: '좋습니다' });
  // The answer already holds what came of it.
  assert.equal(decided.approvals[0].status, 'approved');
  await h.ends(id);
  const done = await h.look(id);
  assert.deepEqual([done.place, done.steps.find(({ node_id }) => node_id === '정리')?.output], [undefined, { answer: '정리 결과' }]);
  assert.deepEqual([h.mac.asked(), h.here.asked()], [['읽기', '정리'], []]);
  assert.ok(done.steps.every((step) => !('lease_token' in step) || !step.lease_token));
  // The other board stays where it was.
  await h.ends((await h.run('뉴스')).run.id);
  assert.deepEqual([h.mac.asked().length, h.here.asked()], [2, ['모으기']]);
  // It ran to its end there, so nothing is left to be told.
  assert.deepEqual(h.kept((store) => store.taken.unsettled()), []);
  await h.gives('견적', 'server');
  await until(() => h.kept((store) => store.flows().length === 0));
});

test('시작하라는 말이나 돌았다는 말이 도중에 사라져도 같은 실행을 두 번 하지 않는다', async (t) => {
  const h = await pair(t, [board('메일', [{ id: '정리' }, { id: '보내기', kind: 'task', effects: 'external' }])]);
  await h.comes();
  await h.gives('메일');
  await h.ask('/flows/메일/ops', { ops: [{ op: 'node.update', id: '보내기', set: { run: [h.mac.send, 'sample@example.com'] } }] });
  // The Mac never hears of it.
  h.way.lost.down = true;
  const { run: { id } } = await h.run('메일');
  await rest();
  assert.deepEqual([h.mac.asked(), (await h.look(id)).place?.waiting], [[], true]);
  h.way.cut(); h.way.mend();
  await h.ends(id, 'waiting');
  const { approvals: [approval] } = await h.look(id);
  // The Mac hears that it may send, and nobody hears that it did.
  h.way.lost.down = false; h.way.lost.up = true;
  void h.ask('/runs/' + id + '/approvals/보내기/decide', { decision: 'approved', args_hash: approval.args_hash, visit: 1 }, 'POST', 409).catch(() => {});
  await until(() => h.mac.sent().length);
  await rest();
  assert.equal((await h.look(id)).run.status, 'waiting');
  h.way.cut(); h.way.mend();
  await h.ends(id);
  assert.deepEqual([h.mac.asked(), h.mac.sent(), h.here.sent()], [['정리'], ['sample@example.com'], []]);
  const { events } = await h.look(id);
  assert.deepEqual(events.map(({ seq }) => seq), events.map((_, i) => events[0].seq + i));
  assert.equal(events.filter(({ type }) => type === 'effect_done').length, 1);
});

test('도는 도중에 연결이 끊기거나 서버가 꺼져도 Mac은 끝까지 하고, 이어지면 결과가 온다', async (t) => {
  const h = await pair(t, [board('뉴스', [{ id: '하나' }, { id: '둘' }, { id: '셋' }])]);
  await h.comes();
  await h.gives('뉴스');
  for (const [i, [away, back]] of [[async () => h.way.cut(), async () => h.way.mend()], [h.closes, h.opens]].entries()) {
    h.mac.hold('둘');
    const { run: { id } } = await h.run('뉴스');
    await until(() => h.mac.asked().length === i * 3 + 2);
    await away();
    if (!i) await until(async () => (await h.look(id)).place?.online === false);
    h.mac.hold();
    await until(() => h.mac.asked().length === i * 3 + 3);
    await until(() => h.kept((store) => store.run(id)?.run.status === 'completed'));
    await back();
    await h.ends(id);
    assert.equal((await h.look(id)).steps.filter(({ status }) => status === 'done').length >= 3, true);
  }
  assert.deepEqual([h.mac.asked(), h.here.asked()], [['하나', '둘', '셋', '하나', '둘', '셋'], []]);
});

test('Mac이 꺼져 있으면 사람이 누른 실행은 거절하고, 예약은 기다렸다가 켜진 뒤 마지막 것만 한 번 한다', async (t) => {
  const h = await pair(t, [board('뉴스', [{ id: '모으기' }])]);
  await h.comes();
  await h.gives('뉴스');
  const { automation: { id } } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: '뉴스', trigger: daily, zone: 'Asia/Seoul' }), view = async () => (await h.ask<AutomationDetail>('/automations/' + id));
  await h.stop();
  await until(async () => !await h.online());
  assert.match((await h.ask<{ error: string }>('/flows/뉴스/runs', { inputs: {}, agents: ['claude'] }, 'POST', 409)).error, /‘MacBook’.*연결되어 있지 않습니다/);
  h.clock('2027-01-02T09:41:00');
  await rest(900);
  const away = await view();
  assert.deepEqual([away.automation.machine?.online, away.automation.machine?.waits, away.past.length], [false, true, 0]);
  await h.comes();
  await until(async () => (await view()).automation.state === 'done');
  const { automation, past } = await view();
  assert.deepEqual([past.length, past[0].due, automation.next_at, automation.machine?.waits], [1, '2027-01-01T23:00:00.000Z', '2027-01-02T23:00:00.000Z', undefined]);
  await h.stop(); await h.comes(); await rest(700);
  assert.deepEqual([(await view()).past.length, h.mac.asked(), h.here.asked()], [1, ['모으기'], []]);
});

test('Mac이 꺼진 동안 멈추라고 한 실행은 켜지자마자 멈추고 다음 단계로 가지 않는다', async (t) => {
  const h = await pair(t, [board('뉴스', [{ id: '하나' }, { id: '둘' }])]);
  await h.comes();
  await h.gives('뉴스');
  h.mac.hold('하나');
  const { run: { id } } = await h.run('뉴스');
  await until(() => h.mac.asked().length === 1);
  await h.works(id);
  h.way.cut();
  await until(async () => !await h.online());
  const { run: stopped } = await h.ask<{ run: RunDetail }>('/runs/' + id + '/cancel', {});
  assert.deepEqual([stopped.run.status, stopped.place?.stopping, stopped.place?.online], ['running', true, false]);
  h.way.mend();
  await h.ends(id, 'cancelled');
  h.mac.hold();
  await rest();
  assert.deepEqual([h.mac.asked(), (await h.look(id)).place], [['하나'], undefined]);
  // One that never came to its Mac begins nowhere.
  h.way.lost.down = true;
  const { run: next } = await h.run('뉴스');
  await h.ask('/runs/' + next.id + '/cancel', {});
  h.way.cut(); h.way.mend();
  await h.ends(next.id, 'cancelled');
  await rest();
  assert.equal(h.mac.asked().length, 1);
});

test('다른 폴더에 복사한 키는 거절하고, 옛 자료로 되돌아간 Mac은 하던 일을 다시 하지 않는다', async (t) => {
  const h = await pair(t, [board('뉴스', [{ id: '하나' }, { id: '둘' }, { id: '셋' }])]);
  await h.comes();
  await h.gives('뉴스');
  h.mac.hold('하나');
  const { run: { id } } = await h.run('뉴스');
  await h.works(id);
  await h.stop();
  cpSync(h.macDir, h.macDir + '-old', { recursive: true });
  h.mac.hold('둘');
  await h.comes();
  await until(() => h.mac.asked().at(-1) === '둘');
  await h.stop();
  // The same folder on another Mac is not the same Mac.
  h.start({ hardware: 'second', aloneMs: 50 });
  await until(() => h.logs.some((line) => /다른 Mac이나 다른 자료 폴더/.test(line)));
  await rest(300);
  assert.deepEqual([h.mac.asked(), await h.online()], [['하나', '하나', '둘'], false]);
  assert.match((await h.machines()).machines[1].problem!, /이미 쓰고 있습니다/);
  await h.stop();
  // Its things from before come back.
  rmSync(h.macDir, { recursive: true });
  cpSync(h.macDir + '-old', h.macDir, { recursive: true });
  h.mac.hold();
  await h.comes();
  await h.ends(id, 'failed');
  assert.match(String((await h.look(id)).events.at(-1)?.payload && ((await h.look(id)).events.at(-1)!.payload as { reason: string }).reason), /예전으로 되돌아가/);
  await rest(300);
  assert.deepEqual([h.mac.asked(), (await h.machines()).machines[1].problem], [['하나', '하나', '둘'], undefined]);
});

test('뺀 Mac에서 돌던 명령은 멈추고, 보드는 남아 서버가 실행한다', async (t) => {
  const h = await pair(t, [board('뉴스', [{ id: '하나' }, { id: '둘' }])]);
  await h.comes();
  await h.gives('뉴스');
  h.mac.hold('하나');
  const { run: { id } } = await h.run('뉴스');
  await h.works(id);
  await h.ask('/machines/' + h.id, undefined, 'DELETE');
  const ended = await h.look(id);
  assert.deepEqual([ended.run.status, ended.place], ['failed', undefined]);
  await until(() => h.kept((store) => store.run(id)?.run.status === 'cancelled'));
  h.mac.hold();
  await h.ends((await h.run('뉴스')).run.id);
  assert.deepEqual([h.mac.asked(), h.here.asked(), (await h.machines()).machines.length], [['하나'], ['하나', '둘'], 1]);
  await until(() => h.logs.some((line) => /이 Mac을 확인할 수 없습니다/.test(line)));
  // Its key is not written anywhere a person or a program may read it.
  assert.equal(h.logs.some((line) => line.includes(h.key())), false);
});

test('꺼져 있는 동안 뺀 Mac은 켜진 뒤에도 하던 실행을 이어 가지 않는다', async (t) => {
  const h = await pair(t, [board('뉴스', [{ id: '하나' }, { id: '둘' }])], { aloneMs: 300 });
  await h.comes();
  await h.gives('뉴스');
  h.mac.hold('하나');
  const { run: { id } } = await h.run('뉴스');
  await h.works(id);
  await h.stop();
  await h.ask('/machines/' + h.id, undefined, 'DELETE');
  h.mac.hold();
  h.start();
  await until(() => h.kept((store) => store.run(id)?.run.status === 'cancelled'));
  await rest(500);
  assert.deepEqual(h.mac.asked(), ['하나']);
});

test('서버가 보이지 않는 채로 켜진 Mac도 잠시 기다린 뒤 하던 실행을 이어 간다', async (t) => {
  const h = await pair(t, [board('뉴스', [{ id: '하나' }, { id: '둘' }])], { aloneMs: 150 });
  await h.comes();
  await h.gives('뉴스');
  h.mac.hold('하나');
  const { run: { id } } = await h.run('뉴스');
  await h.works(id);
  await h.stop();
  h.way.cut();
  h.mac.hold();
  h.start();
  await until(() => h.mac.asked().at(-1) === '둘');
  h.way.mend();
  await h.ends(id);
  assert.deepEqual(h.mac.asked(), ['하나', '하나', '둘']);
});

test('폴더에 연결한 보드는 그 폴더가 있는 Mac에서 돌고, 새 파일이 오면 그 Mac의 파일로 시작한다', async (t) => {
  const h = await pair(t, [board('비교', [{ id: '읽기' }, { id: '보내기', kind: 'task', effects: 'external' }])]), work = join(h.folder, '일하는 곳');
  mkdirSync(work);
  await h.comes();
  const at = h.folder + '/일하는 곳/../일하는 곳';
  await h.ask('/projects', { flow_id: '비교', path: at, machine: h.id });
  const { projects: [project] } = await h.ask<{ projects: { path: string; machine?: { name: string; online: boolean } }[] }>('/projects');
  assert.deepEqual([project.path, project.machine?.name, (await h.machines()).boards], [work, 'MacBook', { 비교: h.id }]);
  assert.match((await h.ask<{ error: string }>('/flows/비교/place', { machine: 'server' }, 'POST', 409)).error, /폴더에 연결된 보드/);
  await h.ask('/projects', { flow_id: '비교', path: join(h.folder, '없는 곳'), machine: h.id }, 'POST', 400);
  await h.ask('/flows/비교/ops', { ops: [{ op: 'node.update', id: '보내기', set: { run: [h.mac.send, '{{inputs.file}}'] } }] });
  const { automation: { id } } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: '비교', trigger: { kind: 'folder', path: h.inbox } });
  const { gates: [gate] } = await h.ask<AutomationDetail>('/automations/' + id);
  assert.deepEqual([gate.state, gate.cwd, gate.files], ['ask', work, [realpathSync(process.execPath), h.mac.send].filter((one) => gate.files!.includes(one))]);
  await h.ask('/automations/' + id + '/allow', { node_id: '보내기', hash: gate.hash, allow: true });
  writeFileSync(join(h.inbox, '가.txt'), '첫 견적');
  let detail!: AutomationDetail;
  // The file lies still for a while before it is taken.
  await h.bounce();
  h.clock('2026-12-30T07:00:11');
  await h.bounce();
  await until(async () => { detail = await h.ask<AutomationDetail>('/automations/' + id); return detail.automation.state === 'done'; });
  const run = await h.look(detail.past[0].run_id!), start = run.steps.find((step) => (step.output as { files?: FileRef[] } | null)?.files?.length), [file] = (start!.output as { files: FileRef[] }).files;
  assert.deepEqual([file.name, h.mac.asked(), h.here.sent(), h.mac.sent().length], ['가.txt', ['읽기'], [], 1]);
  // The command got a copy on its own Mac. The server has one too.
  assert.ok(h.mac.sent()[0].startsWith(join(h.macDir, 'files', 'lent-')) && readFileSync(h.mac.sent()[0], 'utf8') === '첫 견적');
  assert.equal(readFileSync(join(h.dataDir, 'files', file.id), 'utf8'), '첫 견적');
});

test('보드에 붙인 파일은 Mac이 받아서 쓰고, Mac에서 그린 그림은 서버의 보드에서 열린다', async (t) => {
  const deck = JSON.stringify({ structured_output: { blocked: '', locale: 'ko', accent: '#ff8a3d', style: 'oil', cards: ['하나', '둘'].map((title) => ({ kicker: '', title, body: '', source: '', scene: title })) } });
  const h = await pair(t, [board('그림', [{ id: '그리기', makes: { kind: 'images', ratio: '1:1', engine: 'codex' } }])], { painters: { codex: async () => png } });
  writeFileSync(h.mac.claude, '#!' + process.execPath + '\nconst fs=require("node:fs"),text=fs.readFileSync(0,"utf8");fs.writeFileSync(' + JSON.stringify(join(h.folder, 'said')) + ',text);console.log(' + JSON.stringify(deck) + ');');
  await h.comes();
  await h.gives('그림');
  const response = await fetch(h.at() + '/api/flows/그림/files?name=' + encodeURIComponent('설명.txt'), { method: 'POST', headers: { 'x-human-token': owner }, body: '파란 배경' }), { file } = await response.json() as { file: FileRef };
  await h.ask('/flows/그림/ops', { ops: [{ op: 'node.update', id: '그리기', set: { files: [file] } }] });
  const { run: { id } } = await h.run('그림');
  await until(async () => ['completed', 'failed'].includes((await h.look(id)).run.status));
  const { run, steps } = await h.look(id), made = (steps.find(({ node_id }) => node_id === '그리기')!.output as { made?: { items: { image?: string }[] } } | null)?.made;
  assert.equal(run.status, 'completed', steps.map(({ error }) => error).join());
  assert.match(readFileSync(join(h.folder, 'said'), 'utf8'), /파란 배경/);
  assert.equal(made!.items.filter(({ image }) => image).length, 2);
  for (const { image } of made!.items) assert.deepEqual(readFileSync(join(h.dataDir, 'images', id, image!)), png);
  // The Mac keeps none of them once the server has all.
  await until(() => !existsSync(join(h.macDir, 'images', id)));
  // Nobody else may put a picture there.
  for (const [key, status] of [['mac_' + 'x'.repeat(43), 401], [h.key(), 404]] as const) assert.equal((await fetch(h.at() + '/api/machine/images/r_other/a.png', { method: 'PUT', headers: { authorization: 'Bearer ' + key }, body: 'x' })).status, status);
});

test('미리 허용한 것을 거두면 도는 중인 Mac에서도 다시 묻고, 지운 보드는 Mac에도 남지 않는다', async (t) => {
  const h = await pair(t, [board('메일', [{ id: '정리' }, { id: '보내기', kind: 'task', effects: 'external' }])]);
  await h.comes();
  await h.gives('메일');
  await h.ask('/flows/메일/ops', { ops: [{ op: 'node.update', id: '보내기', set: { run: [h.mac.send, 'sample@example.com'] } }] });
  const { automation: { id } } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: '메일', trigger: daily }), detail = () => h.ask<AutomationDetail>('/automations/' + id);
  const { gates: [gate] } = await detail(), allow = (on: boolean) => h.ask('/automations/' + id + '/allow', { node_id: '보내기', hash: gate.hash, allow: on });
  await allow(true);
  h.mac.hold('정리');
  await h.ask('/automations/' + id + '/run', {});
  await until(() => h.mac.asked().length === 1);
  await allow(false);
  h.mac.hold();
  await until(async () => (await detail()).automation.state === 'waiting');
  assert.deepEqual(h.mac.sent(), []);
  await h.ask('/automations/' + id + '/stop', { run_id: (await detail()).past[0].run_id });
  await until(async () => (await detail()).automation.state === 'stopped');
  await allow(true);
  await h.ask('/automations/' + id + '/run', {});
  await until(async () => (await detail()).automation.state === 'done');
  assert.deepEqual(h.mac.sent(), ['sample@example.com']);
  // While it cannot be asked, nothing is made up.
  await h.stop();
  await until(async () => !await h.online());
  assert.match((await detail()).gates_problem!, /연결되어 있지 않습니다/);
  await h.ask('/automations/' + id + '/allow', { node_id: '보내기', hash: gate.hash, allow: true }, 'POST', 409);
  await h.ask('/flows/메일', undefined, 'DELETE');
  await h.comes();
  await until(() => h.kept((store) => store.flows().length === 0));
});

test('밖에서 온 에이전트도 Mac에서 도는 실행의 단계를 받아 끝낼 수 있다', async (t) => {
  const h = await pair(t, [board('뉴스', [{ id: '하나' }])]);
  await h.comes();
  await h.gives('뉴스');
  const { run: { id } } = await h.run('뉴스', []);
  const { packet } = await h.ask<{ packet: StepPacket }>('/runs/' + id + '/next', { agent: 'claude' });
  assert.equal(packet.node_id, '하나');
  await h.ask('/runs/' + id + '/steps/하나/submit', { lease_token: 'x', submission_id: 's0', output: {} }, 'POST', 409);
  const { accepted, run } = await h.ask<{ accepted: boolean; run: RunDetail }>('/runs/' + id + '/steps/하나/submit', { lease_token: packet.lease_token, submission_id: 's1', output: { answer: '끝' } });
  assert.deepEqual([accepted, run.run.status, run.steps.find(({ node_id }) => node_id === '하나')?.output], [true, 'completed', { answer: '끝' }]);
  assert.deepEqual(h.mac.asked(), []);
});

test('Mac은 매일 보드와 파일을 백업해 둔다', async (t) => {
  const h = await pair(t, [board('뉴스', [{ id: '하나' }]), three()]);
  const { file } = await (await fetch(h.at() + '/api/flows/뉴스/files?name=a.txt', { method: 'POST', headers: { 'x-human-token': owner }, body: '원본' })).json() as { file: FileRef };
  await h.comes();
  const backup = join(h.macDir, 'backup'), day = () => existsSync(backup) ? readdirSync(backup).filter((name) => /^\d{4}-/.test(name) && existsSync(join(backup, name, 'aflow.db'))) : [];
  await until(() => day().length === 1);
  const store = new Store(join(backup, day()[0], 'aflow.db'));
  try { assert.deepEqual(store.flows().map(({ id }) => id).sort(), ['견적', '뉴스']); } finally { store.close(); }
  assert.equal(readFileSync(join(backup, 'files', file.id), 'utf8'), '원본');
  assert.equal((await fetch(h.at() + '/api/machine/backup')).status, 401);
  for (const path of ['../aflow.db', 'files/../aflow.db', '/etc/hosts', 'push-key.pem', 'touch/key.json']) assert.equal((await fetch(h.at() + '/api/machine/backup/file?path=' + encodeURIComponent(path), { headers: { authorization: 'Bearer ' + h.key() } })).status, 404, path);
});

test('허용한 사람의 기기만 열리고, 다른 사이트나 모르는 키로는 Mac의 연결을 열 수 없다', async (t) => {
  const h = await pair(t, [three()], {}, ['me@example.com', 'ceo@example.com']), line = (headers: Record<string, string>) => new Promise<string>((done) => {
    const socket = new WebSocket(h.at().replace('http', 'ws') + '/machine', { headers });
    socket.on('open', () => { socket.terminate(); done('열림'); }).on('error', (error) => done(/(\d+)$/.exec(error.message)?.[1] ?? error.message));
  });
  const key = { authorization: 'Bearer ' + h.key() }, from = (login?: string) => ({ host: 'board.example.ts.net', 'x-forwarded-for': '100.64.0.1', ...(login && { 'tailscale-user-login': login }) });
  assert.deepEqual(await Promise.all([key, { ...key, origin: 'https://evil.example' }, { authorization: 'Bearer mac_' + 'x'.repeat(43) }, {}, { ...key, ...from('ME@example.com') }, { ...key, ...from('other@example.com') }, { ...key, ...from() }].map(line)), ['열림', '403', '401', '401', '열림', '403', '403']);
});

test('a Mac before 1.9 goes on with what was allowed ahead, so a guest cannot approve in its automations', async t => {
  const { guestAt } = await import('./session.fixture.ts');
  const { sure } = await import('./confirm.fixture.ts');
  const h = await pair(t, [board('mail', [{ id: 'review', kind: 'approval' }, { id: 'send', kind: 'task', effects: 'external' }]), board('talk', [{ id: 'review', kind: 'approval' }])]);
  const mac = h.start() as unknown as { send(message: FromMachine): void }, send = mac.send.bind(mac);
  mac.send = (message) => send(message.type === 'hello' ? { ...message, touch: undefined } : message);
  await until(h.online);
  await h.gives('mail');
  await h.gives('talk');
  await h.ask('/flows/mail/ops', { ops: [{ op: 'node.update', id: 'send', set: { run: [h.mac.send, 'sample'] } }] });
  const { automation: { id } } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: 'mail', trigger: daily });
  const path = '/automations/' + id, detail = () => h.ask<AutomationDetail>(path);
  const gate = (await detail()).gates.find(g => g.node_id === 'send')!;
  await h.ask(path + '/allow', { node_id: gate.node_id, hash: gate.hash, allow: true });
  await h.ask(path + '/run', {});
  await until(async () => (await detail()).automation.state === 'waiting');
  const run = (await detail()).past[0].run_id!, guest = guestAt(h.at(), h.dataDir);
  const decide = async (id: string, who: Record<string, string>) => {
    await until(async () => (await h.look(id)).approvals.length);
    const ask = (await h.look(id)).approvals[0];
    return fetch(h.at() + '/api/runs/' + id + '/approvals/review/decide', { method: 'POST', headers: who,
      body: JSON.stringify({ decision: 'approved', visit: ask.visit, args_hash: ask.args_hash }) });
  };
  const refused = await decide(run, guest);
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /업데이트/);
  assert.deepEqual(h.mac.sent(), []);
  assert.equal((await decide((await h.run('talk', [])).run.id, guest)).status, 200, 'a run that a person started allows nothing ahead');
  const headers = { 'x-human-token': owner };
  assert.equal((await sure(extra => decide(run, { ...headers, ...extra }), headers)).status, 200);
  await until(() => h.mac.sent().length);
});

test('a Mac that goes back to a version before 1.9 hears that a guest looked, so nothing goes ahead by itself', async t => {
  const { guestAt } = await import('./session.fixture.ts');
  const h = await pair(t, [board('mail', [{ id: 'review', kind: 'approval' }, { id: 'send', kind: 'task', effects: 'external' }])]);
  await h.comes();
  await h.gives('mail');
  await h.ask('/flows/mail/ops', { ops: [{ op: 'node.update', id: 'send', set: { run: [h.mac.send, 'sample'] } }] });
  const { automation: { id } } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: 'mail', trigger: daily });
  const path = '/automations/' + id, detail = () => h.ask<AutomationDetail>(path);
  const gate = (await detail()).gates.find(g => g.node_id === 'send')!;
  const allow = (yes: boolean) => h.ask(path + '/allow', { node_id: gate.node_id, hash: gate.hash, allow: yes });
  await allow(true);
  await h.ask(path + '/run', {});
  await until(async () => (await detail()).automation.state === 'waiting');
  const run = (await detail()).past[0].run_id!, look = (await h.look(run)).approvals[0];
  // Before the look, whichever version the Mac has, what is allowed ahead stays allowed.
  const heard: ToMachine[] = [], old = async () => {
    await h.stop();
    await until(async () => !await h.online());
    heard.length = 0;
    const mac = h.start() as unknown as { send(message: FromMachine): void; hear(message: ToMachine): void }, send = mac.send.bind(mac), hear = mac.hear.bind(mac);
    mac.send = (message) => send(message.type === 'hello' ? { ...message, touch: undefined } : message);
    mac.hear = (message) => { heard.push(message); hear(message); };
    await until(h.online);
  };
  const told = () => heard.flatMap((message) => message.type === 'allowed' && message.id === run ? [Object.keys(message.allowed)] : []);
  await old();
  await until(() => told().length);
  assert.deepEqual(told(), [['send']]);
  await h.stop();
  await until(async () => !await h.online());
  await h.comes();
  assert.equal((await fetch(h.at() + '/api/runs/' + run + '/approvals/review/decide', { method: 'POST', headers: guestAt(h.at(), h.dataDir),
    body: JSON.stringify({ decision: 'approved', visit: look.visit, args_hash: look.args_hash }) })).status, 200);
  // It may go back while the server is away, so what it wrote down itself says so too, and a new line does not bring it back.
  const written = () => h.kept((store) => store.taken.allowed(run));
  assert.deepEqual(written(), {});
  await h.bounce();
  assert.deepEqual(written(), {});
  await old();
  await until(() => told().length);
  await allow(false);
  await allow(true);
  await until(() => told().length === 3);
  assert.deepEqual(told(), [[], [], []]);
  assert.deepEqual(h.mac.sent(), []);
});

test('A20/24/26 a guest review on a remote automation waits, removal or disconnect cannot approve it', async t => {
  const { guestAt } = await import('./session.fixture.ts');
  const { enrolled } = await import('./confirm.fixture.ts');
  const h = await pair(t, [board('mail', [{ id: 'review', kind: 'approval' }, { id: 'send', kind: 'task', effects: 'external' }])]);
  await h.comes();
  await h.gives('mail');
  await h.ask('/flows/mail/ops', { ops: [{ op: 'node.update', id: 'send', set: { run: [h.mac.send, 'sample'] } }] });
  const { automation: { id } } = await h.ask<{ automation: AutomationView }>('/automations', { flow_id: 'mail', trigger: daily });
  const path = '/automations/' + id, detail = () => h.ask<AutomationDetail>(path);
  const gate = (await detail()).gates.find(g => g.node_id === 'send')!;
  await h.ask(path + '/allow', { node_id: gate.node_id, hash: gate.hash, allow: true });
  await h.ask(path + '/run', {});
  await until(async () => (await detail()).automation.state === 'waiting');
  const run = (await detail()).past[0].run_id!, base = h.at() + '/api/runs/' + run + '/approvals/';
  const headers = { 'x-human-token': owner }, device = await enrolled(h.at(), headers);
  const decide = async (id: string, who: Record<string, string>) => {
    const ask = (await h.look(run)).approvals.find(a => a.node_id === id)!;
    return fetch(base + id + '/decide', { method: 'POST', headers: who,
      body: JSON.stringify({ decision: 'approved', visit: ask.visit, args_hash: ask.args_hash }) });
  };
  assert.equal((await decide('review', guestAt(h.at(), h.dataDir))).status, 200);
  assert.equal((await h.look(run)).approvals.find(a => a.node_id === 'send')?.status, 'pending');
  const { confirm } = await (await decide('send', headers)).json();
  assert.equal(confirm.about.machine, h.id);
  assert.equal((await fetch(h.at() + '/api/confirm/asks/' + confirm.id + '/mac', { method: 'POST', headers, body: JSON.stringify({ device: device.id }) })).status, 200);
  await h.ask('/flows/mail/place', { machine: 'server' }, 'POST', 409);
  await h.stop();
  await until(async () => !await h.online());
  const proof = { ...headers, 'x-anthill-confirm': confirm.id };
  const offline = await decide('send', proof);
  assert.equal(offline.status, 409);
  assert.equal((await offline.json()).confirm, undefined);
  await h.ask('/machines/' + h.id, undefined, 'DELETE');
  assert.equal((await decide('send', proof)).status, 409);
  assert.deepEqual(h.mac.sent(), []);
});

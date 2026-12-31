import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { appLocales, confirmReason, type ConfirmText } from '@aflow/core';
import { FakeTouch } from './confirm.fixture.ts';
import { Touch, type TouchHelper } from './touch.ts';
import { checkSignature } from './webauthn.ts';

function folder(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'touch-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const ask: ConfirmText = { v: 1, app: 'anthill', server: 'example', id: 'q_example', until: Date.now() - 600_000, about: { kind: 'device.add', name: 'Mac', device: 'mac' } };
const text = JSON.stringify(ask), signal = new AbortController().signal;
const code = (code: string) => ({ details: { code } });

test('A9/11/22 window limits, clock skew and cancelled replacement keep the old key', async t => {
  const dir = folder(t), helper = new FakeTouch(), key = join(dir, 'touch/key.json');
  let now = 1, stop = false;
  const touch = new Touch(dir, { now: () => now, helper: { create: () => helper.create(), sign: (data, signal) =>
    stop ? Promise.resolve({ code: 'cancelled' }) : helper.sign(data, signal) } });
  const made = await touch.enroll(text, signal);
  const old = readFileSync(key, 'utf8');
  assert.equal(statSync(key).mode & 0o777, 0o600);
  assert.equal(statSync(join(dir, 'touch')).mode & 0o777, 0o700);
  stop = true;
  for (let i = 0; i < 3; i++) await assert.rejects(touch.enroll(text, signal), code('cancelled'));
  assert.equal(readFileSync(key, 'utf8'), old);
  await assert.rejects(touch.sign(text, signal, made.public), code('paused'));
  now += 60_000;
  stop = false;
  assert.ok((await touch.sign(text, signal, made.public)).signature);
  await assert.rejects(touch.sign(text.replace('device.add', 'unknown'), signal, made.public), code('old'));
});

test('A9/12 helper preparation precedes the 60 second timer, only one window opens', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = new FakeTouch(), dir = folder(t);
  let hang = false;
  const helper: TouchHelper = { create: () => fake.create(), sign: (data, signal) =>
    hang ? new Promise(resolve => signal.addEventListener('abort', () => resolve({ code: 'cancelled' }))) : fake.sign(data, signal) };
  const touch = new Touch(dir, { helper });
  const made = await touch.enroll(text, signal);
  const updated = new Touch(dir, { helper });
  hang = true;
  const first = updated.sign(text, signal, made.public);
  await assert.rejects(updated.sign(text, signal, made.public), code('busy'));
  t.mock.timers.tick(60_000);
  await assert.rejects(first, code('timeout'));
});

test('A15 all locales show safe names, folder and long command warning', () => {
  const values = appLocales.map(locale => confirmReason({ kind: 'command', flow: 'f', run: 'r', rev: 1, node: 'n', visit: 1, hash: 'h', always: true,
    machine: 'server', mac: 'M\u2066', board: 'B\u202e', step: 'S\t', folder: '/' + 'd'.repeat(500), line: 'echo\n' + 'a'.repeat(400) }, locale));
  assert.equal(new Set(values).size, 7);
  for (const value of values) {
    assert.match(value, /B\\u\{202e\}/);
    assert.match(value, /echo\\u\{a\}a+…/);
    assert.match(value, /\/d{199}…/);
    assert.ok(value.endsWith('。') || value.endsWith('.'));
  }
});

test('A11 invalid replacement signature never overwrites an existing key', async t => {
  const dir = folder(t), helper = new FakeTouch(), key = join(dir, 'touch/key.json');
  await new Touch(dir, { helper }).enroll(text, signal);
  const old = readFileSync(key, 'utf8');
  const invalid = new Touch(dir, { helper: { create: () => helper.create(), sign: async () => ({ signature: 'bad' }) } });
  await assert.rejects(invalid.enroll(text, signal), code('failed'));
  assert.equal(readFileSync(key, 'utf8'), old);
});

test('A11 replacements the server refused leave the key it trusts, and only that one', async t => {
  const dir = folder(t), touch = new Touch(dir, { helper: new FakeTouch() });
  const trusted = await touch.enroll(text, signal), refused = await touch.enroll(text, signal, trusted.public);
  const last = await touch.enroll(text, signal, trusted.public);
  for (const { public: key } of [trusted, last]) checkSignature(text, key, (await touch.sign(text, signal, key)).signature);
  await assert.rejects(touch.sign(text, signal, refused.public), code('missing'));
  await touch.enroll(text, signal);
  await assert.rejects(touch.sign(text, signal, trusted.public), code('missing'));
  writeFileSync(join(dir, 'touch/key.json'), '{');
  await assert.rejects(touch.sign(text, signal, trusted.public), code('missing'));
  const mended = await touch.enroll(text, signal, trusted.public);
  assert.ok((await touch.sign(text, signal, mended.public)).signature);
});

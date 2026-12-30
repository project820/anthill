import assert from 'node:assert/strict';
import test from 'node:test';
import { expandLinks } from './boardLinks.ts';
import { lint, lintMessage } from './lint.ts';
import { appLocales } from './locale.ts';
import pack from './locales/lint.ts';
import { applyOps, normalizeEdge, normalizeNode, OpError } from './ops.ts';
import { checkRule, evalRule, renderTemplate } from './rule.ts';
import { validate } from './schema.ts';
import type { FlowDoc, FlowNode, JsonSchema, LintIssue } from './types.ts';

const board = (id: string, nodes: FlowNode[], edges: FlowDoc['edges'] = []): FlowDoc => ({
  flow: { id, title: '원본 보드', layout: 'LR', rev: 1, created_at: '', updated_at: '', mode: 'agentic' },
  nodes, edges,
});

const location = ({ code, level, node, edge }: LintIssue) => ({ code, level, node, edge });

test('lint and stored proposal checks render in each locale without changing codes or user text', () => {
  const title = '사용자 "{1}"\n제목';
  const outcome = '검토 {1}';
  const port = '포트 {1}';
  const doc = board('host', [
    normalizeNode({ id: 'start', kind: 'start' }),
    normalizeNode({ id: 'parallel', kind: 'start' }),
    normalizeNode({ id: 'decision', kind: 'decision', title, rule: 'config.foo == 1', outcomes: [outcome] }),
    normalizeNode({ id: 'end', kind: 'end', inputs: [{ id: port, label: port, required: true }] }),
    ...(['missing', 'loop', 'deep', 'large'] as const).map(state =>
      normalizeNode({ id: state, kind: 'group', link: { flow: 'another-board', state } })),
  ], [
    normalizeEdge({ id: 'a', source: 'start', target: 'decision' }),
    normalizeEdge({ id: 'b', source: 'parallel', target: 'decision' }),
    normalizeEdge({ id: 'c', source: 'decision', target: 'end', target_port: '잘못된 {1}', when: '기타 {1}' }),
  ]);
  const before = structuredClone(doc);
  const saved: LintIssue[] = JSON.parse(JSON.stringify(lint(doc).issues));
  const find = (issues: LintIssue[], code: string) => {
    const issue = issues.find(candidate => candidate.code === code);
    assert.ok(issue, code);
    return issue.message;
  };
  assert.match(find(saved, 'bad_rule'), /rule path must start/);
  assert.equal(saved.find(issue => issue.code === 'unknown_port')?.edge, 'c');
  for (const locale of appLocales) {
    const result = lint(doc, locale);
    assert.equal(result.ok, false, locale);
    assert.deepEqual(result.issues.map(location), saved.map(location), locale);
    assert.deepEqual(result.issues.map(issue => issue.message), saved.map(issue => lintMessage(issue, locale)), locale);
    assert.ok(find(result.issues, 'missing_join').includes(title), locale);
    assert.ok(find(result.issues, 'missing_join').includes('any/all'), locale);
    assert.ok(find(result.issues, 'port_required').includes(port), locale);
    assert.ok(find(result.issues, 'when_unknown').includes('기타 {1}'), locale);
    assert.ok(find(result.issues, 'outcome_uncovered').includes(outcome), locale);
    assert.ok(find(result.issues, 'bad_rule').includes('inputs.'), locale);
    assert.notEqual(find(result.issues, 'bad_rule'), find(saved, 'bad_rule'), locale);
    if (locale !== 'ko') {
      for (const issue of result.issues) {
        assert.notEqual(issue.message, find(saved, issue.code), `${locale} ${issue.code}`);
        assert.equal(lintMessage(issue, locale), issue.message, `${locale} ${issue.code}`);
      }
    }
  }
  assert.deepEqual(doc, before);
  assert.equal(lintMessage({ level: 'error', code: 'missing_join', message: title }, 'ja'), title);
  assert.equal(lintMessage({ level: 'error', code: 'unknown', message: title }, 'ja'), title);
});

test('localizing rules and templates affects diagnostics only', () => {
  const ctx = { inputs: { text: '사용자가 쓴 {0}' }, steps: {} };
  const invalid = 'inputs.text = "원문"';
  assert.equal(checkRule(invalid), 'rule syntax: <path> [== <json>]');
  assert.equal(evalRule('inputs.text == "사용자가 쓴 {0}"', ctx, 'fr'), 'true');
  assert.equal(renderTemplate('original: {{inputs.text}}', ctx, 'fr'), 'original: 사용자가 쓴 {0}');
  assert.throws(() => evalRule(invalid, ctx), { message: 'invalid rule: ' + invalid });
  assert.throws(() => evalRule(invalid, ctx, 'fr'), { message: 'Règle non valide : ' + invalid });
  assert.throws(
    () => evalRule('inputs.text == no-quote', ctx, 'es'),
    { name: 'SyntaxError', message: 'El valor de comparación debe ser JSON. Escribe las cadenas entre comillas dobles.' },
  );
  assert.throws(
    () => renderTemplate('{{steps.unknown.output}}', ctx, 'ja'),
    { message: 'テンプレートのパス steps.unknown.output が見つかりません。' },
  );
});

test('schema diagnostics keep nested paths, type tokens and verbatim enum values', () => {
  const schema: JsonSchema = {
    type: 'object', required: ['사용자{1}'],
    properties: {
      values: {
        type: 'array', items: {
          type: 'object', properties: { count: { type: ['integer', 'null'] }, state: { enum: ['승인{0}', 'rejected'] } },
        },
      },
    },
  };
  const value = { values: [{ count: 'many', state: 'other' }] };
  assert.deepEqual(validate(schema, value), [
    '$.사용자{1}: required',
    '$.values[0].count: expected integer|null, got string',
    '$.values[0].state: must be one of ["승인{0}","rejected"]',
  ]);
  assert.deepEqual(validate(schema, value, '$', 'zh-Hant'), [
    '$.사용자{1}：必填項目。',
    '$.values[0].count：預期為 integer|null，實際為 string。',
    '$.values[0].state：必須是 ["승인{0}","rejected"] 其中一項。',
  ]);
  assert.deepEqual(validate(schema, { '사용자{1}': true, values: [{ count: null, state: '승인{0}' }] }, '$', 'zh-Hant'), []);
});

test('operation diagnostics keep the original error and leave the board unchanged', () => {
  const doc = board('host', [
    normalizeNode({ id: 'group{0}', kind: 'group', link: { flow: 'quoted' } }),
    normalizeNode({ id: 'outside', title: '사용자 제목' }),
  ]);
  const before = structuredClone(doc);
  assert.throws(() => applyOps(doc, [
    { op: 'node.update', id: 'outside', set: { title: '임시 제목' } },
    { op: 'node.update', id: 'outside', set: { group: 'group{0}' } },
  ]), error => {
    assert.ok(error instanceof OpError);
    assert.equal(error.message, 'op[1] node.update: group group{0} quotes another board and takes no nodes');
    assert.equal(error.messageFor('fr'), 'op[1] node.update : le groupe group{0} est lié à un autre tableau et ne peut pas contenir de nœuds.');
    return true;
  });
  assert.throws(() => normalizeNode({ id: 'n', link: { flow: 'other' } }), error => {
    assert.ok(error instanceof OpError);
    assert.equal(error.messageFor('en'), 'Only groups can have a board link (link).');
    return true;
  });
  assert.deepEqual(doc, before);
});

test('linked run goal labels localize without changing the board, goal, title or rule text', () => {
  const host = board('host', [normalizeNode({ id: 'quote', kind: 'group', link: { flow: 'linked' } })]);
  const quoted = board('linked', [
    normalizeNode({ id: 'step', kind: 'agent', agent: 'codex', title: '원본 노드', body: '원본 본문' }),
    normalizeNode({ id: 'check', kind: 'decision', title: '조건 노드', rule: 'inputs.status == "approved"' }),
  ]);
  const linked = { title: '링크 제목', doc: quoted };
  quoted.flow.goal = '사용자가 쓴 목표 {0}';
  const read = (id: string) => id === 'linked' ? linked : null;
  const original = structuredClone(linked);
  const snapshot = expandLinks(host, read, { run: true, locale: 'es' });
  const step = snapshot.nodes.find(node => node.id === 'quote--step');
  assert.equal(snapshot.nodes[0].title, '링크 제목');
  assert.equal(step?.title, '원본 노드');
  assert.equal(step?.body, '원본 본문\n\nObjetivo del tablero que contiene este paso: 사용자가 쓴 목표 {0}');
  assert.equal(snapshot.nodes.find(node => node.id === 'quote--check')?.rule, 'inputs.status == "approved"');
  assert.equal(expandLinks(host, read).nodes.find(node => node.id === 'quote--step')?.body, '원본 본문');
  assert.deepEqual(linked, original);
});

test('every lint catalog row has six translations with the original placeholders', () => {
  const placeholders = (message: string) => [...message.matchAll(/\{\d+\}/g)].map(match => match[0]).sort();
  for (const [source, translations] of Object.entries(pack)) {
    assert.equal(translations.length, appLocales.length - 1, source);
    for (const translation of translations) {
      assert.ok(translation.trim(), source);
      assert.deepEqual(placeholders(translation), placeholders(source), source);
    }
  }
});

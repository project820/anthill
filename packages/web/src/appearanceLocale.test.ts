/// <reference types="node" />
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  appLocales, EDGE_PATTERNS, localeTag, normalizeNode, resolveEdgeStyle, SKINS, THEMES,
  type AppLocale, type EdgeStyle, type FlowDoc, type Op, type StyleSwatch,
} from '@aflow/core';
import appearance from '../../core/src/locales/appearance.ts';
import { catalogs, type Messages } from '../../core/src/messages.ts';
import { getAppLocale, setAppLocale, ui } from './i18n.ts';
import { SkinFace } from './Skin.tsx';
import { Choices, ColorField, EdgeStyleFields, EditableField, skinLabel, StylePanel, SwatchSection } from './StylePanel.tsx';
import { fieldConflicts, fieldKey, TitleConflictScope } from './titleConflicts.tsx';

const swatch: StyleSwatch = { id: 'sample', target: 'edge', name: '견본 {0}', edge: { color: '#224466' } };
const doc: FlowDoc = {
  flow: {
    id: 'appearance', title: '새 보드', layout: 'LR', rev: 3, created_at: '', updated_at: '',
    theme: 'signal', canvas: { skin: 'metro', grid: 'lines', wires: 'blend', color: '#334455' },
    edge_types: [{ id: 'type', name: '새 선 유형', description: '원본 설명 {0}', style: { pattern: 'solid' }, exec: true }],
    styles: [swatch],
  },
  nodes: [],
  edges: [],
};

function forLocales(run: (locale: AppLocale) => void) {
  const previous = getAppLocale();
  try {
    for (const locale of appLocales) {
      setAppLocale(locale);
      run(locale);
    }
  } finally { setAppLocale(previous); }
}

const translations: Messages = Object.assign({}, ...catalogs);
function expected(locale: AppLocale, source: string) {
  assert.ok(translations[source], source);
  return locale === 'ko' ? source : translations[source][appLocales.indexOf(locale) - 1];
}

type Element = ReactElement<{ children?: ReactNode; className?: string; onClick?: () => void }>;
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Element['props']>(node)) return [];
  return [node, ...elements(node.props.children)];
}

function capture(render: () => ReactNode) {
  let tree: ReactNode;
  function Probe() {
    tree = render();
    return tree;
  }
  const html = renderToStaticMarkup(createElement(Probe));
  return { html, tree: elements(tree) };
}

test('every appearance message has six translations with matching placeholders', () => {
  const fields = (message: string) => (message.match(/\{\d+\}/g) ?? []).sort();
  for (const [source, translations] of Object.entries(appearance)) {
    assert.equal(translations.length, appLocales.length - 1, source);
    for (const translation of translations) {
      assert.ok(translation.trim(), source);
      assert.doesNotMatch(translation, /[가-힣]/u, source);
      assert.deepEqual(fields(translation), fields(source), source);
    }
  }
});

test('appearance options change copy in seven variants and save the same IDs and colors', () => {
  const before = structuredClone(doc);
  forLocales((locale) => {
    const patches: Extract<Op, { op: 'flow.update' }>['set'][] = [];
    const edit = (ops: Op[]) => {
      assert.equal(ops.length, 1);
      assert.equal(ops[0].op, 'flow.update');
      patches.push(ops[0].set);
      return true;
    };
    const { html, tree } = capture(() => StylePanel({ doc, edit }));
    assert.equal(patches.length, 0);
    for (const source of ['노드 테마', '배경과 선', '선 유형 추가', '견본 라이브러리', '신호등'] as const) {
      assert.ok(html.includes(expected(locale, source)), `${locale} ${source}`);
    }
    for (const { id, about } of SKINS) {
      assert.ok(html.includes(skinLabel(id)), `${locale} ${id}`);
      assert.ok(html.includes(expected(locale, about)), `${locale} ${about}`);
      assert.ok(existsSync(new URL('./skins/' + locale + '/' + id + '.jpg', import.meta.url)), locale + ': ' + id);
    }
    assert.ok(html.includes('value="견본 {0}"'));
    assert.ok(html.includes('value="새 선 유형"'));
    assert.ok(html.includes('원본 설명 {0}'));

    const grid = tree.find((element) => element.props.className === 'skin-grid');
    const skinButtons = elements(grid).filter((element) => element.type === 'button');
    assert.equal(skinButtons.length, SKINS.length);
    for (const button of skinButtons) {
      button.props.onClick!();
      const { skin: _, ...canvas } = doc.flow.canvas!;
      assert.deepEqual(patches.pop(), { canvas: button.key === 'classic' ? canvas : { ...canvas, skin: button.key } });
    }
    const themeButtons = tree.filter((element) => element.props.className === 'inspect-theme-card');
    assert.deepEqual(themeButtons.map((button) => button.key).sort(), THEMES.map(({ id }) => id).sort());
    for (const button of themeButtons) {
      button.props.onClick!();
      assert.deepEqual(patches.pop(), { theme: button.key });
    }
    const choices = tree.filter((element) => element.type === Choices) as ReactElement<Parameters<typeof Choices<string>>[0]>[];
    assert.deepEqual(choices.map(({ props }) => props.options.map(({ value }) => value)),
      [['none', 'dots', 'lines'], ['auto', 'blend', 'theme']]);
    for (const [index, choice] of choices.entries()) {
      for (const button of elements(Choices(choice.props)).filter((element) => element.type === 'button')) {
        button.props.onClick!();
        const field = index === 0 ? 'grid' : 'wires';
        assert.deepEqual(patches.pop(), { canvas: { ...doc.flow.canvas, [field]: button.key } });
      }
    }
    const color = tree.find((element) => element.type === ColorField) as ReactElement<Parameters<typeof ColorField>[0]>;
    const chips = elements(ColorField(color.props)).filter((element) => element.props.className === 'inspect-color-chip');
    assert.equal(chips.length, color.props.palette.length);
    for (const [index, chip] of chips.entries()) {
      chip.props.onClick!();
      assert.deepEqual(patches.pop(), { canvas: { ...doc.flow.canvas, color: color.props.palette[index] } });
    }
    color.props.save('#785634');
    assert.deepEqual(patches.pop(), { canvas: { ...doc.flow.canvas, color: '#785634' } });
    color.props.reset!();
    assert.deepEqual(patches.pop(), { canvas: { skin: 'metro', grid: 'lines', wires: 'blend' } });
    const addType = tree.find((element) => element.props.className === 'inspect-action appearance-action')!;
    addType.props.onClick!();
    const types = patches.pop()?.edge_types;
    assert.deepEqual(types?.[0], doc.flow.edge_types![0]);
    assert.match(types?.[1]?.id ?? '', /^t_/);
    assert.deepEqual(Object.assign({}, types?.[1], { id: 'generated' }), {
      id: 'generated', name: expected(locale, '새 선 유형'), description: '', style: {}, exec: true,
    });
    assert.equal(patches.length, 0);
    assert.deepEqual(doc, before);
  });
});

test('localized line patterns and arrow labels keep their values in every variant', () => {
  forLocales(() => {
    const theme = THEMES[0];
    let style: EdgeStyle | undefined;
    const { tree } = capture(() => EdgeStyleFields({ theme, resolved: resolveEdgeStyle({}, {}, theme), save: (next) => { style = next; } }));
    const [patterns, arrows] = tree.filter((element) => element.type === Choices) as ReactElement<Parameters<typeof Choices<string>>[0]>[];
    assert.deepEqual(patterns.props.options.map(({ value }) => value), [...EDGE_PATTERNS]);
    assert.deepEqual(arrows.props.options.map(({ value }) => value), ['none', 'end', 'start', 'both']);
    for (const [field, choice] of [['pattern', patterns], ['arrow', arrows]] as const) {
      for (const button of elements(Choices(choice.props)).filter((element) => element.type === 'button')) {
        button.props.onClick!();
        assert.deepEqual(style, { [field]: button.key });
      }
    }
  });
});

test('a board-wide edge description never takes the selected node’s description draft', () => {
  const scope = { flowId: doc.flow.id, nodeId: 'selected' };
  const key = fieldKey(scope, '설명')!;
  fieldConflicts.set(key, '노드의 미해결 초안');
  try {
    forLocales(() => {
      const html = renderToStaticMarkup(createElement(TitleConflictScope, scope,
        createElement(StylePanel, { doc, edit: () => assert.fail() })));
      assert.ok(html.includes('원본 설명 {0}'));
      assert.ok(!html.includes('노드의 미해결 초안'));
      assert.equal(fieldConflicts.get(key), '노드의 미해결 초안');
    });
  } finally { fieldConflicts.delete(key); }
});

test('swatches preserve supplied names and wait for composition to end before saving', () => {
  const previous = getAppLocale();
  try {
    const saved: StyleSwatch[] = [];
    const applied: StyleSwatch[] = [];
    const draw = (name: string) => capture(() => SwatchSection({
      doc, target: 'edge', name, style: swatch.edge,
      edit(ops) {
        assert.equal(ops[0].op, 'flow.update');
        saved.push(ops[0].set.styles!.at(-1)!);
        return true;
      },
      apply: (next) => applied.push(next),
    }));
    setAppLocale('ja');
    const literal = '새 선 견본 {0}';
    const { html, tree } = draw(literal);
    assert.ok(html.includes(`placeholder="${literal}"`));
    assert.ok(html.includes('スタイル見本「견본 {0}」を適用'));
    const input = tree.find((element) => element.type === 'input') as ReactElement<{
      onCompositionStart: () => void; onCompositionEnd: () => void;
    }>;
    const form = tree.find((element) => element.type === 'form') as ReactElement<{
      onSubmit: (event: { preventDefault: () => void }) => void;
    }>;
    input.props.onCompositionStart();
    setAppLocale('fr');
    form.props.onSubmit({ preventDefault() {} });
    assert.equal(saved.length, 0);
    input.props.onCompositionEnd();
    form.props.onSubmit({ preventDefault() {} });
    assert.equal(saved[0].name, literal);
    assert.deepEqual(saved[0].edge, swatch.edge);
    tree.find((element) => element.props.className === 'inspect-swatch-apply')!.props.onClick!();
    assert.deepEqual(applied, [swatch]);
    assert.ok(draw('').html.includes(expected('fr', '새 선 견본')));
  } finally { setAppLocale(previous); }
});

test('editable field ignores Enter and defers saving during CJK composition', (t) => {
  let timerCount = 0, blurs = 0;
  const saved: string[] = [];
  Object.defineProperty(globalThis, 'window', {
    configurable: true, value: { clearTimeout() {}, setTimeout: () => ++timerCount },
  });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  const { tree } = capture(() => EditableField({ label: ui('이름'), value: '원본', save: (next) => saved.push(next) }));
  const field = tree.find((element) => element.type === 'input') as ReactElement<{
    onCompositionStart: () => void;
    onCompositionEnd: (event: { currentTarget: { value: string } }) => void;
    onChange: (event: { target: { value: string } }) => void;
    onKeyDown: (event: { key: 'Enter'; nativeEvent: { isComposing: boolean; keyCode: number }; currentTarget: { blur: () => void } }) => void;
    onBlur: () => void;
  }>;
  const enter = (keyCode: number) => field.props.onKeyDown({
    key: 'Enter', nativeEvent: { isComposing: false, keyCode }, currentTarget: { blur: () => { blurs++; } },
  });
  field.props.onCompositionStart();
  for (const value of ['未', '确认', '확정']) {
    field.props.onChange({ target: { value } });
    enter(13);
    field.props.onBlur();
  }
  assert.deepEqual({ saved, timerCount, blurs }, { saved: [], timerCount: 0, blurs: 0 });
  field.props.onCompositionEnd({ currentTarget: { value: '확정' } });
  enter(229);
  assert.equal(blurs, 0);
  assert.equal(timerCount, 1);
  enter(13);
  assert.equal(blurs, 1);
  field.props.onBlur();
  field.props.onBlur();
  assert.deepEqual(saved, ['확정']);
});

test('skin faces localize gate help, pick prompts and scale display without rewriting node values', () => {
  const gate = normalizeNode({ id: 'gate', kind: 'gate', title: '게이트', gate: 'and' });
  const scale = normalizeNode({ id: 'scale', title: '배율', control: { kind: 'scale', min: 0, max: 20, step: 0.125, value: 12.125, unit: '%' } });
  const pick = normalizeNode({ id: 'pick', title: '고르기', control: { kind: 'pick', picked: [1], options: [{ name: '원문' }, { name: '고르기' }] } });
  const before = structuredClone({ gate, scale, pick });
  const draw = (item: FlowDoc['nodes'][number], gate?: string) => renderToStaticMarkup(createElement(SkinFace, {
    item, name: item.title, title: item.title, gate, free: false, box: {},
  }));
  forLocales((locale) => {
    const gateFace = draw(gate, 'AND');
    assert.ok(gateFace.includes(expected(locale, '모두 끝나면 지나갑니다')));
    assert.ok(gateFace.includes('<b>AND</b>'));
    if (pick.control?.kind !== 'pick') return assert.fail('fixture must be a pick control');
    assert.ok(draw(pick).includes('<b>고르기</b>'));
    assert.ok(draw({ ...pick, control: { ...pick.control, picked: [] } }).includes(`<b>${expected(locale, '고르기')}</b>`));
    const formatted = new Intl.NumberFormat(localeTag(locale), { useGrouping: false, maximumFractionDigits: 6 }).format(12.125);
    const scaleFace = draw(scale);
    assert.ok(scaleFace.includes('aria-valuenow="12.125"'));
    assert.ok(scaleFace.includes(`aria-valuetext="${formatted}%"`));
    assert.deepEqual({ gate, scale, pick }, before);
  });
});

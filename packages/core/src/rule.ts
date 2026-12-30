import type { AppLocale } from './locale.ts';
import { tr } from './messages.ts';

/**
 * 분기 규칙과 템플릿.
 * 규칙 문법(안전한 최소 문법):  <경로> [ (==|!=) <JSON 값> ]
 *   경로: inputs.a.b 또는 steps.<node_id>.output.a.b 또는 steps.<node_id>.outcome
 *   비교가 없으면 경로 값 자체를 문자열로 바꾼 값이 결과다(true/false/문자열).
 *   비교가 있으면 "true" 또는 "false"가 결과다.
 */
export interface RuleContext {
  inputs: Record<string, unknown>;
  steps: Record<string, { output?: unknown; outcome?: string | null }>;
  run?: { id: string };
  visit?: number;
}

export function getPath(ctx: unknown, path: string): unknown {
  let cur: unknown = ctx;
  for (const part of path.split('.')) {
    if (cur === null || cur === undefined) return undefined;
    if (typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

const RULE_RE = /^\s*([A-Za-z_][\w.-]*)\s*(?:(==|!=)\s*(.+?))?\s*$/;

const ruleSources = {
  'rule syntax: <path> [== <json>]': '규칙 형식은 <path> [== <json>]입니다.',
  'rule path must start with inputs. or steps.': '규칙 경로는 inputs. 또는 steps.로 시작해야 합니다.',
  'rule comparison value must be JSON (strings in double quotes)': '비교할 값은 JSON이어야 합니다. 문자열은 큰따옴표로 묶으세요.',
} as const;

export function ruleMessage(message: string, locale: AppLocale): string {
  return Object.hasOwn(ruleSources, message) ? tr(locale, ruleSources[message as keyof typeof ruleSources]) : message;
}

export function checkRule(rule: string, locale?: AppLocale): string | null {
  const message = ruleError(rule);
  return locale && message ? ruleMessage(message, locale) : message;
}

function ruleError(rule: string): keyof typeof ruleSources | null {
  const m = RULE_RE.exec(rule);
  if (!m) return 'rule syntax: <path> [== <json>]';
  if (!/^(inputs|steps)\./.test(m[1])) return 'rule path must start with inputs. or steps.';
  if (m[3] !== undefined) {
    try { JSON.parse(m[3]); } catch { return 'rule comparison value must be JSON (strings in double quotes)'; }
  }
  return null;
}

export function evalRule(rule: string, ctx: RuleContext, locale?: AppLocale): string {
  const m = RULE_RE.exec(rule);
  if (!m) throw new Error(locale ? tr(locale, '잘못된 규칙입니다: {0}', rule) : 'invalid rule: ' + rule);
  const v = getPath(ctx, m[1]);
  if (m[2]) {
    let lit: unknown;
    try { lit = JSON.parse(m[3]); }
    catch (error) {
      if (!locale) throw error;
      throw new SyntaxError(ruleMessage('rule comparison value must be JSON (strings in double quotes)', locale), { cause: error });
    }
    const eq = JSON.stringify(v) === JSON.stringify(lit);
    return String(m[2] === '==' ? eq : !eq);
  }
  if (v === undefined || v === null) return 'null';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

/** {{경로}}를 값으로 바꾼다. 객체는 JSON 문자열로 넣는다. 없는 경로는 오류. */
export function renderTemplate(s: string, ctx: RuleContext, locale?: AppLocale): string {
  return s.replace(/\{\{\s*([A-Za-z_][\w.-]*)\s*\}\}/g, (_, p: string) => {
    const v = p === 'visit' ? ctx.visit : getPath(ctx, p);
    if (v === undefined) throw new Error(locale ? tr(locale, '템플릿 경로 {0}을 찾을 수 없습니다.', p) : 'template path not found: ' + p);
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  });
}

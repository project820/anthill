import { automationMessageText, type AutomationMessage } from './automations.ts';
import type { AppLocale } from './locale.ts';
import { tr } from './messages.ts';
import type { JsonSchema } from './types.ts';

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

function typeMatches(want: string, got: string): boolean {
  return want === got || (want === 'number' && got === 'integer');
}

/** JSON Schema 부분집합 검사. 오류 메시지 목록을 돌려준다(빈 배열이면 통과). */
export function validate(schema: JsonSchema | null | undefined, value: unknown, path = '$', locale: AppLocale = 'en'): string[] {
  return validateProblems(schema, value, path).map(problem =>
    automationMessageText(problem, (source, ...values) => tr(locale, source, ...values)));
}

export function validateProblems(schema: JsonSchema | null | undefined, value: unknown, path = '$'): AutomationMessage[] {
  if (!schema) return [];
  const errs: AutomationMessage[] = [];
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const got = typeOf(value);
    if (!types.some((t) => typeMatches(t, got))) {
      return [{ source: '{0}: 기대한 타입은 {1}이고 실제 타입은 {2}입니다.', values: [path, types.join('|'), got] }];
    }
  }
  if (schema.enum && !schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) {
    errs.push({ source: '{0}: {1} 중 하나여야 합니다.', values: [path, JSON.stringify(schema.enum)] });
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    for (const k of schema.required ?? []) if (!(k in obj)) {
      errs.push({ source: '{0}: 필수 항목입니다.', values: [`${path}.${k}`] });
    }
    for (const [k, s] of Object.entries(schema.properties ?? {})) {
      if (k in obj) errs.push(...validateProblems(s, obj[k], `${path}.${k}`));
    }
  }
  if (Array.isArray(value) && schema.items) {
    value.forEach((v, i) => errs.push(...validateProblems(schema.items, v, `${path}[${i}]`)));
  }
  return errs;
}

/** CLI(--output-schema 등)에 넘길 수 있는 엄격한 스키마로 바꾼다. object에는 additionalProperties:false를 붙인다. */
export function toStrictSchema(schema: JsonSchema): Record<string, unknown> {
  const out: Record<string, unknown> = { ...schema };
  if (schema.properties) {
    out.properties = Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, toStrictSchema(v)]));
    out.additionalProperties = false;
    out.required = Object.keys(schema.properties);
  }
  if (schema.items) out.items = toStrictSchema(schema.items);
  return out;
}

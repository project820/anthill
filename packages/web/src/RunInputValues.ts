import { localeTag, type FlowDoc } from '@aflow/core';
import { getAppLocale, ui } from './i18n.ts';

export const runDateTime = (time: string) => new Date(time).toLocaleString(localeTag(getAppLocale()), {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
export const runNumber = (value: number) => value.toLocaleString(localeTag(getAppLocale()), { maximumSignificantDigits: 21 });
export const runSeconds = (value: number) => new Intl.NumberFormat(localeTag(getAppLocale()), { style: 'unit', unit: 'second' }).format(value);

export const isRunComposition = (event: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>) => event.isComposing || event.keyCode === 229;

export class RunMessage extends Error {
  constructor(readonly source: string, readonly values: (string | number)[] = []) { super(source); }
  display() { return ui(this.source, ...this.values.map(value => typeof value === 'number' ? runNumber(value) : value)); }
}

export const runErrorText = (error: string | RunMessage) => typeof error === 'string' ? error : error.display();

export type RunInputs = Record<string, unknown>;
type InputType = 'text' | 'boolean' | 'advanced';
export type RunInputHint = { path: string[]; type: InputType };

const textReferences = /(?<![\p{L}\p{N}_.-])inputs\.([\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*)/gu;
const templateReferences = /\{\{\s*inputs\.([\w-]+(?:\.[\w-]+)*)\s*\}\}/g;
const decisionReference = /^\s*inputs\.([\w-]+(?:\.[\w-]+)*)(?:\s*(?:==|!=)\s*(.+?))?\s*$/;

export function inferRunInputs(doc: FlowDoc): RunInputHint[] {
  const paths = new Map<string, InputType | undefined>();
  function add(path: string, type?: InputType) {
    const current = paths.get(path);
    paths.set(path, current && type && current !== type ? 'advanced' : current ?? type);
  }

  for (const node of doc.nodes) {
    if (node.kind === 'note' || node.kind === 'group' || node.kind === 'draft') continue;
    // In Korean prose the particle touches the variable (inputs.person의).
    for (const match of node.body.matchAll(textReferences)) {
      add(match[1].replace(/(?<=[a-zA-Z0-9_])(?:에서|으로|에게|에는|을|를|은|는|이|가|의|에|와|과|로|만|도)$/u, ''));
    }
    if (node.kind === 'task') for (const arg of node.run ?? []) {
      for (const match of arg.matchAll(templateReferences)) add(match[1]);
    }
    if (node.kind === 'approval') for (const path of node.show ?? []) {
      if (path.startsWith('inputs.') && path.slice(7).split('.').every(Boolean)) add(path.slice(7));
    }
    if (node.kind === 'decision' && node.rule) {
      const match = decisionReference.exec(node.rule);
      if (match) {
        const literal = match[2];
        const type = literal === undefined ? undefined : literal === 'true' || literal === 'false'
          ? 'boolean' : literal.startsWith('"') ? 'text' : 'advanced';
        add(match[1], type);
      }
    }
  }
  return [...paths].flatMap(([path, type]) => {
    if (!type && [...paths.keys()].some((other) => other.startsWith(path + '.'))) return [];
    return [{ path: path.split('.'), type: type ?? 'text' }];
  });
}

export const blockedInput = Symbol('blocked input');

function isRecord(value: unknown): value is RunInputs {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function readRunInput(inputs: RunInputs, path: string[]): unknown {
  let value: unknown = inputs;
  for (const key of path) {
    if (!isRecord(value)) return blockedInput;
    if (!Object.hasOwn(value, key)) return undefined;
    value = value[key];
  }
  return value;
}

export function setRunInput(inputs: RunInputs, [key, ...rest]: string[], value: string | boolean | undefined): RunInputs {
  if (!rest.length) {
    if (value !== undefined) return { ...inputs, [key]: value };
    const copy = { ...inputs };
    delete copy[key];
    return copy;
  }
  const child = Object.hasOwn(inputs, key) ? inputs[key] : {};
  if (!isRecord(child)) throw new RunMessage('상위 입력값은 고급 JSON에서 수정해 주세요.');
  return { ...inputs, [key]: setRunInput(child, rest, value) };
}

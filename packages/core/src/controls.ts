/*
 * A thing to pick or to turn, instead of words to type. The control only decides what the node says: its answer is a plain
 * sentence like any other, so every step, engine and older version works with it as it is.
 */
export interface PickOption { name: string; /** What is handed on when this is picked. Its name, when left out. */ text?: string }
export interface PickControl { kind: 'pick'; options: PickOption[]; /** By place. */ picked: number[]; many?: boolean; /** The next step runs once for each. */ each?: boolean }
export interface ScaleControl { kind: 'scale'; min: number; max: number; step: number; value: number; unit?: string; /** What a value means, from each of these up. */ levels?: { from: number; text: string }[] }
/** A place that waits for a file. */
export interface FileControl { kind: 'file' }
/** Plain words that may stay empty. */
export interface TextControl { kind: 'text' }
export type Control = (PickControl | ScaleControl | FileControl | TextControl) & { /** Runs go on without it. */ optional?: boolean; /** Left alone when the others are shuffled or set. */ locked?: boolean };
export interface Preset { id: string; name: string; /** By node. */ values: Record<string, { /** Names of the options, so that they are found again when the list changes. */ picked?: string[]; value?: number; answer?: string }> }
export const MOST_OPTIONS = 60, MOST_PRESETS = 40;

const rec = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
const said = (value: unknown, most: number) => typeof value === 'string' ? value.trim().slice(0, most) : '';
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const real = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
/** On a mark of the scale, without the crumbs of adding tenths. */
export const onScale = ({ min, max, step }: Pick<ScaleControl, 'min' | 'max' | 'step'>, value: number) => Number(Math.min(max, Math.max(min, min + Math.round((value - min) / step) * step)).toFixed(6));

export function checkedControl(value: unknown): Control | undefined {
  const raw = rec(value), rest = { ...(raw.optional === true && { optional: true }), ...(raw.locked === true && { locked: true }) };
  if (raw.kind === 'file' || raw.kind === 'text') return { kind: raw.kind, ...rest };
  if (raw.kind === 'pick') {
    const options = list(raw.options).map(rec).map((one): PickOption => { const name = said(one.name, 80), text = said(one.text, 2000); return { name, ...(text && text !== name && { text }) }; }).filter((one) => one.name).slice(0, MOST_OPTIONS);
    if (!options.length) return;
    const picked = [...new Set(list(raw.picked))].filter((at): at is number => Number.isInteger(at) && !!options[at as number]), many = raw.many === true || raw.each === true;
    return { kind: 'pick', options, picked: many ? picked : picked.slice(0, 1), ...(many && { many }), ...(raw.each === true && { each: true }), ...rest };
  }
  if (raw.kind === 'scale') {
    const { min, max, step, value: at } = raw;
    if (!real(min) || !real(max) || min >= max) return;
    const by = real(step) && step > 0 && step <= max - min ? step : 1, unit = said(raw.unit, 12);
    const levels = list(raw.levels).map(rec).flatMap(({ from, text }) => real(from) && said(text, 1) ? [{ from, text: said(text, 2000) }] : []).sort((a, b) => a.from - b.from).slice(0, 40);
    return { kind: 'scale', min, max, step: by, value: onScale({ min, max, step: by }, real(at) ? at : min), ...(unit && { unit }), ...(levels.length && { levels }), ...rest };
  }
}
export const levelOf = (control: ScaleControl) => control.levels?.filter((level) => level.from <= control.value).at(-1);
/** What the node says with the control as it stands. */
export function controlSays(control: Control): string {
  if (control.kind === 'pick') {
    const all = control.picked.flatMap((at) => control.options[at] ?? []).map((one) => one.text ?? one.name);
    return control.each && all.length ? all.map((one, i) => (i + 1) + '. ' + one).join('\n') : all.join('\n');
  }
  return control.kind === 'scale' ? levelOf(control)?.text ?? control.value + (control.unit ?? '') : '';
}
/** In a word or two, for the face of a node. */
export const controlShort = (control: Control) => control.kind === 'pick' ? control.picked.map((at) => control.options[at]?.name).filter(Boolean).join(', ') : control.kind === 'scale' ? control.value + (control.unit ?? '') : '';

export function checkedPresets(value: unknown): Preset[] | undefined {
  if (!Array.isArray(value)) return;
  return value.map(rec).flatMap(({ id, name, values }): Preset[] => typeof id === 'string' && id && said(name, 1) ? [{ id: id.slice(0, 60), name: said(name, 40), values: Object.fromEntries(Object.entries(rec(values)).slice(0, 200).map(([node, one]) => { const { picked, value: at, answer } = rec(one); const names = Array.isArray(picked) ? picked.filter((name): name is string => typeof name === 'string') : undefined; return [node, { ...(names && (names.length || !(picked as unknown[]).length) && { picked: names.slice(0, MOST_OPTIONS) }), ...(real(at) && { value: at }), ...(typeof answer === 'string' && { answer: answer.slice(0, 20_000) }) }]; })) }] : []).slice(0, MOST_PRESETS);
}

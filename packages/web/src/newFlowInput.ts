import type { Template } from '@aflow/core';
import { ui } from './i18n.ts';

// A new board can be the only open editor, before a workspace has mounted.
export function unsavedNewFlow(page: Pick<Document, 'querySelector'> = document): boolean {
  return !!page.querySelector<HTMLTextAreaElement>('.start-flow textarea[data-unsent]')?.value.trim();
}

// Anything that does not fit a board title must travel with the new board as a prompt.
export const needsPrompt = (value: string) => value.trim().length > 160;

// The server limits titles in UTF-16 code units. Readers count visible characters.
const graphemes = new Intl.Segmenter();
export function promptLength(value: string): number {
  const text = value.trim();
  if (!/[^\x20-\x7e\n\t\u00c0-\u00ff\u3041-\u3096\u30a1-\u30fa\u4e00-\u9fff\uac00-\ud7a3]/.test(text)) return text.length;
  let count = 0;
  for (const _ of graphemes.segment(text)) count++;
  return count;
}

export function newFlowInput(value: string, template?: Pick<Template, 'title' | 'id'>) {
  const text = value.trim();
  const fallback = () => ui(template?.title || '새 보드');
  if (!needsPrompt(text)) return { title: text.replace(/\s+/g, ' ') || fallback(), starter: template?.id ?? 'topic' };
  const line = text.split('\n').find(line => /[\p{L}\p{N}]/u.test(line));
  const heading = line?.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, '') ?? '';
  // Keep accents, emoji and CJK characters intact at the title boundary.
  let title = '';
  for (const { segment, index } of graphemes.segment(heading)) {
    if (index + segment.length > 40) break;
    title += segment;
  }
  return { title: title || fallback(), starter: template?.id ?? 'blank', prompt: text };
}

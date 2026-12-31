import { realpath } from 'node:fs/promises';
import { isAppLocale, lintMessage, tr, type LintIssue, type LintResult } from '@aflow/core';

import { currentTalk } from './talk.ts';

const configuredLocale = process.env.AFLOW_LOCALE;
export const mcpLocale = isAppLocale(configuredLocale) ? configuredLocale : 'ko';
export const localeHeaders = { 'x-anthill-locale': mcpLocale };
export const mcpText = (source: string, ...values: (string | number)[]) => tr(mcpLocale, source, ...values);

function localizeIssues(issues: LintIssue[]): LintIssue[] {
  return issues.map(issue => typeof issue?.code === 'string' && typeof issue.message === 'string'
    ? { ...issue, message: lintMessage(issue, mcpLocale) }
    : issue);
}

export function localizeLint(lint: LintResult): LintResult {
  return mcpLocale === 'ko' ? lint : { ...lint, issues: localizeIssues(lint.issues) };
}

/** 앱 서버 HTTP 클라이언트. MCP 도구와 테스트가 같이 쓴다. */
export const BASE = (process.env.AFLOW_URL ?? 'http://127.0.0.1:4848').replace(/\/$/, '');
const loopback = ['localhost', '127.0.0.1', '[::1]'];
export async function projectOnDisk(path: string): Promise<string> {
  return loopback.includes(new URL(BASE).hostname) ? path : realpath(path);
}
// The bridge accepts only editor credentials and never inherits human approval rights.
export const editorKey=process.env.AFLOW_EDITOR_TOKEN;
if(editorKey){
  const url=new URL(BASE);
  if(!editorKey.startsWith('edit_') || url.protocol!=='http:' || !loopback.includes(url.hostname) ||
    url.origin!==BASE)throw new Error(mcpText('로컬 서버 주소와 보드 초대 키를 확인하세요.'));
}
export const ACTOR = process.env.AFLOW_ACTOR ?? 'agent';

export async function api(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<any> {
  let res: Response;
  const talk = currentTalk();
  try {
    res = await fetch(BASE + path, {
      method,
      redirect:'error',
      signal,
      headers: { 'content-type': 'application/json', 'x-actor': ACTOR, ...localeHeaders, ...(talk && { 'x-anthill-talk': talk.program + ':' + talk.id }), ...(editorKey?{'x-editor-token':editorKey}:{}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error(mcpText('Agentic Flow 서버({0})에 연결할 수 없습니다. 앱을 먼저 실행해 주세요: cd app && npm start', BASE));
  }
  const text = await res.text();
  let data: any;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!res.ok) {
    const issues = mcpLocale !== 'ko' && Array.isArray(data?.issues) ? localizeIssues(data.issues) : data?.issues;
    const recent = Array.isArray(data?.recent) ? '\n' + JSON.stringify({recent:data.recent}) : '';
    throw new Error(`${method} ${path} → ${res.status}: ${data?.error ?? text}${issues ? '\n' + JSON.stringify(issues) : ''}${recent}`);
  }
  return data;
}

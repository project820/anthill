/** @jsxRuntime automatic */
import { ui, useLanguage } from './i18n.ts';
import { useEffect, useMemo, useState } from 'react';
import { CATALOG_CHANGED, makeApi, readIdentity, type Api, type Identity } from './api.ts';
import { Icon } from './icons.tsx';
import type { Gateway } from '@aflow/core';

/** What the connected LLM harnesses (Codex, Claude Code, Grok) offer: their models and the installed skills. */
export const harnesses = ['codex', 'claude', 'grok'] as const;
export type Harness = typeof harnesses[number];
export const isHarness = (agent?: string | null): agent is Harness => harnesses.some((name) => name === agent);
export type ModelOption = { id: string; label?: string };
export type ModelCatalog = { harnesses: Partial<Record<Harness, { models: ModelOption[]; source?: string; /** Whether the program is on this Mac. */ installed?: boolean }>>; efforts: string[]; /** Whether Codex was set to go through OpenCodex. */ gateway?: Gateway };
export type SkillInfo = { name: string; description: string; path: string; source: string };

type CatalogApi = Pick<Api, 'models' | 'skills'>;
let sessionClient: { identity: Identity; api: CatalogApi } | undefined;

function catalogApi() {
  const identity = readIdentity();
  const previous = sessionClient?.identity;
  if (!sessionClient || previous?.token !== identity.token || previous.editor !== identity.editor || previous.actor !== identity.actor) {
    sessionClient = { identity, api: makeApi(identity) };
  }
  return sessionClient.api;
}

function useLoaded<T>(load: (api: CatalogApi, machine?:string) => Promise<T>, fallback: T, api?: CatalogApi, machine?:string) {
  const [loaded, setLoaded] = useState<{ api?: CatalogApi; machine?:string; load: typeof load; value: T }>();
  const [asked, askAgain] = useState(0);
  useEffect(() => {
    const again = () => askAgain((n) => n + 1);
    window.addEventListener(CATALOG_CHANGED, again);
    return () => window.removeEventListener(CATALOG_CHANGED, again);
  }, []);
  useEffect(() => {
    let active = true;
    void load(api ?? catalogApi(),machine).catch(() => fallback).then((value) => {
      if (active) setLoaded({ api, machine, load, value });
    });
    return () => { active = false; };
  }, [api, asked, fallback, load, machine]);
  return loaded?.load === load && loaded.api === api && loaded.machine === machine ? loaded.value : fallback;
}

const emptyCatalog: ModelCatalog = { harnesses: {}, efforts: [] };
const emptySkills: { skills: SkillInfo[]; state?: 'ready' | 'failed' } = { skills: [] };
const listModels = (api: CatalogApi,machine?:string) => api.models(machine);
const listSkills = (api: CatalogApi,machine?:string): Promise<typeof emptySkills> => api.skills(machine).then(({ skills }) => ({ skills: skills ?? [], state: 'ready' as const }), () => ({ skills: [], state: 'failed' as const }));
export const useCatalog = (api?: CatalogApi,machine?:string) => useLoaded(listModels, emptyCatalog, api,machine);
export const useSkills = (api?: CatalogApi,machine?:string) => useLoaded(listSkills, emptySkills,api,machine);

const effortSources: Record<string, string> = {
  minimal: '최소', low: '낮음', medium: '보통', high: '높음', xhigh: '매우 높음', max: '최대', ultra: '최상',
};

export const effortLabels: Record<string, string> = {};
for (const [key, source] of Object.entries(effortSources)) {
  Object.defineProperty(effortLabels, key, { enumerable: true, get: () => ui(source) });
}

/** Skills a step should use. The agent reads each SKILL.md before it works. */
export function SkillPicker({ value, save, api, machine }: { value: string[]; save: (next: string[]) => void; api?:Api; machine?:string }) {
  useLanguage();
  const { skills, state } = useSkills(machine?api:undefined,machine);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const matches = useMemo(() => {
    const words = query.trim().toLowerCase();
    return skills.filter((skill) => !value.includes(skill.name) &&
      (!words || skill.name.toLowerCase().includes(words) || skill.description.toLowerCase().includes(words))).slice(0, 40);
  }, [skills, query, value]);
  const describe = (name: string) => skills.find((skill) => skill.name === name)?.description;
  return <div className="skill-picker">
    <span className="inspect-label">{ui("스킬")}</span>
    {value.length > 0 && <ul className="skill-chips">{value.map((name) => <li key={name} title={describe(name)}>
      <span>{name}</span>
      <button type="button" className="icon-button" aria-label={ui('{0} 스킬 빼기', name)} onClick={() => save(value.filter((item) => item !== name))}><Icon name="close" size={12} /></button>
    </li>)}</ul>}
    <input type="search" value={query} placeholder={skills.length ? ui('스킬 이름이나 설명으로 찾기') : state === 'failed' ? ui('스킬 목록을 불러오지 못했습니다') : state ? ui('설치된 스킬이 없습니다') : ui('설치된 스킬을 불러오는 중')}
      aria-label={ui("스킬 찾기")} onFocus={() => setOpen(true)} onBlur={() => window.setTimeout(() => setOpen(false), 150)}
      onChange={(event) => { setQuery(event.target.value); setOpen(true); }} />
    {open && matches.length > 0 && <ul className="skill-options" role="listbox" aria-label={ui("설치된 스킬")}>
      {matches.map((skill) => <li key={skill.source + skill.name}><button type="button" role="option" aria-selected={false}
        onMouseDown={(event) => event.preventDefault()} onClick={() => { save([...value, skill.name]); setQuery(''); }}>
        <strong>{skill.name}</strong><small>{skill.description}</small><em>{skill.source}</em>
      </button></li>)}
    </ul>}
    <p className="inspect-hint">{ui("이 단계를 맡은 에이전트가 먼저 고른 스킬의 지침을 읽고 따릅니다.")}</p>
  </div>;
}

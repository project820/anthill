import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { programHomes } from './homes.ts';
import type { AgentName, SkillInfo, SkillRef } from '@aflow/core';

function frontmatterValue(header: string, field: string) {
  const match = header.match(new RegExp(`^${field}:[ \\t]*(.*)$`, 'm'));
  if (!match) return '';
  const value = match[1].trim();
  if (/^[>|][+-]?$/.test(value)) {
    const lines = header.slice(match.index! + match[0].length + 1).match(/^(?:[ \t]+[^\n]*\n?|\n)+/)?.[0] ?? '';
    const trimmed = lines.trim().split('\n').map((line) => line.trim());
    return trimmed.join(value[0] === '>' ? ' ' : '\n');
  }
  if (value.startsWith('"') && value.endsWith('"')) {
    try { return JSON.parse(value) as string; } catch { return value.slice(1, -1); }
  }
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replaceAll("''", "'");
  return value.replace(/\s+#.*$/, '');
}

function fromDirectory(directory: string, source: SkillInfo['source']): SkillInfo[] {
  let entries;
  try { entries = readdirSync(directory, { withFileTypes: true }); } catch { return []; }
  return entries.sort((a, b) => a.name.localeCompare(b.name)).flatMap((entry) => {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) return [];
    const path = join(directory, entry.name, 'SKILL.md');
    try {
      if (!statSync(path).isFile()) return [];
      const header = readFileSync(path, 'utf8').replace(/\r\n/g, '\n').match(/^\uFEFF?---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/)?.[1];
      if (!header) return [];
      const name = frontmatterValue(header, 'name').trim();
      return name ? [{ name, description: frontmatterValue(header, 'description'), path, source }] : [];
    } catch { return []; }
  });
}

export class SkillCatalog {
  private expires = 0;
  private skills: SkillInfo[] | undefined;

  constructor(private readonly projectDir: string, private readonly now: () => number) {}

  list(): SkillInfo[] {
    if (this.skills && this.now() < this.expires) return this.skills;
    const homes = programHomes();
    const roots = [
      [join(this.projectDir, '.agents', 'skills'), 'project'],
      [join(homes.codex, 'skills'), 'codex'],
      [join(homedir(), '.agents', 'skills'), 'agents'],
      [join(homes.claude, 'skills'), 'claude'],
    ] as const;
    this.skills = roots.flatMap(([directory, source]) => [
      ...fromDirectory(directory, source), ...fromDirectory(join(directory, '.system'), source),
    ]);
    this.expires = this.now() + 30_000;
    return this.skills;
  }

  resolve(names: string[], agent?: AgentName) {
    const skills: SkillRef[] = [];
    const missing: string[] = [];
    if (!names.length) return { skills, missing };
    const installed = this.list();
    for (const name of names) {
      const matches = installed.filter((skill) => skill.name === name);
      const match = matches.find((skill) => skill.source === 'project')
        ?? matches.find((skill) => skill.source === agent)
        ?? matches[0];
      if (match) skills.push({ name, path: match.path });
      else missing.push(name);
    }
    return { skills, missing };
  }
}

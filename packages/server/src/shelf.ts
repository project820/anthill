import { randomUUID } from 'node:crypto';
import { boardCaptions, ideaText, tr, type BoardHit, type BoardShelf } from '@aflow/core';
import { requestLocale } from './language.ts';
import { ApiError, text } from './errors.ts';
import type { Store } from './store.ts';

const MOST_WORDS = 6, MOST_BOARDS = 40, MOST_HITS = 4, MOST_TOGETHER = 1000;
const plain = (value: string) => value.normalize('NFC').toLowerCase();

/** Projects are shelves for boards. They need no folder on this Mac, unlike the connections in Projects. */
export class Shelf {
  constructor(private store: Store, private changed: () => void) {}

  read(): BoardShelf {
    return this.store.setting('shelf') ?? { projects: [], boards: {}, pinned: [] };
  }
  private write(change: (shelf: BoardShelf) => unknown) {
    const result = this.store.transaction(() => {
      const shelf = this.read();
      const made = change(shelf);
      this.store.setSetting('shelf', shelf);
      return { shelf, ...(typeof made === 'string' && { created: made }) };
    });
    this.changed();
    return result;
  }

  command(body: Record<string, unknown>) {
    const locale = requestLocale();
    const name = () => {
      const value = text(body.name, tr(locale, '프로젝트 이름')).trim();
      if (value.length > 80 || /[\r\n]/.test(value)) throw new ApiError(400, '프로젝트 이름은 한 줄, 80자까지 쓸 수 있습니다.');
      return value;
    };
    const board = () => { const id = text(body.flow_id, tr(locale, '보드')); this.store.flowHeader(id); return id; };
    /** One board or several. Either all of them are there, or nothing is changed. */
    const boards = () => {
      const ids = body.flow_ids ?? (body.flow_id === undefined ? [] : [body.flow_id]);
      if (!Array.isArray(ids)) throw new ApiError(400, '함께 옮길 보드를 목록으로 보내 주세요.');
      if (ids.length > MOST_TOGETHER) throw new ApiError(400, tr(locale, '함께 옮길 보드는 {0}개까지 고를 수 있습니다.', MOST_TOGETHER));
      const known = [...new Set(ids.map((id) => text(id, tr(locale, '보드'))))];
      for (const id of known) this.store.flowHeader(id);
      return known;
    };
    const project = (shelf: BoardShelf, id: unknown) => {
      const found = shelf.projects.find((item) => item.id === id);
      if (!found) throw new ApiError(404, '프로젝트를 찾을 수 없습니다.');
      return found;
    };
    switch (body.action) {
      case 'create': {
        const label = name(), first = boards();
        return this.write((shelf) => {
          const id = 'p_' + randomUUID().slice(0, 8);
          shelf.projects.push({ id, name: label });
          for (const flow of first) { this.store.talks.keep(flow); shelf.boards[flow] = id; }
          return id;
        });
      }
      case 'rename': { const label = name(); return this.write((shelf) => { project(shelf, body.project_id).name = label; }); }
      // The boards stay. They only lose their shelf.
      case 'remove': return this.write((shelf) => {
        const { id } = project(shelf, body.project_id);
        shelf.projects = shelf.projects.filter((item) => item.id !== id);
        for (const flow of Object.keys(shelf.boards)) if (shelf.boards[flow] === id) delete shelf.boards[flow];
      });
      case 'move': {
        const ids = boards();
        if (!ids.length) throw new ApiError(400, '옮길 보드를 고르세요.');
        return this.write((shelf) => {
          const to = body.project_id === null ? undefined : project(shelf, body.project_id).id;
          for (const id of ids) if (to) { this.store.talks.keep(id); shelf.boards[id] = to; } else delete shelf.boards[id];
        });
      }
      case 'pin': { const id = board(); return this.write((shelf) => {
        shelf.pinned = shelf.pinned.filter((item) => item !== id);
        if (body.pinned === true) { this.store.talks.keep(id); shelf.pinned.unshift(id); }
      }); }
      default: throw new ApiError(400, '프로젝트에 할 일을 확인하세요.');
    }
  }

  forget(id: string) {
    const shelf = this.read();
    if (!shelf.boards[id] && !shelf.pinned.includes(id)) return;
    this.write((next) => { delete next.boards[id]; next.pinned = next.pinned.filter((item) => item !== id); });
  }

  /** Boards in which every word appears: in the title, in the project, or in what is written on the nodes. */
  search(query: string, hidden: ReadonlySet<string> = new Set()): { boards: BoardHit[]; more: boolean } {
    const words = [...new Set(plain(query).split(/\s+/).filter(Boolean))].slice(0, MOST_WORDS);
    if (!words.length) return { boards: [], more: false };
    const shelf = this.read(), names = new Map(shelf.projects.map((item) => [item.id, plain(item.name)]));
    const flows = this.store.flows().filter((flow) => !hidden.has(flow.id));
    const nodes = new Map(words.map((word) => [word, this.store.nodesWith(word)]));
    const said = new Map(words.map((word) => [word, this.store.talksWith(word)]));
    const found: (BoardHit & { rank: number })[] = [];
    for (const flow of flows) {
      const title = plain(flow.title), project = names.get(shelf.boards[flow.id] ?? '') ?? '';
      if (!words.every((word) => title.includes(word) || project.includes(word) || nodes.get(word)!.has(flow.id) || said.get(word)!.has(flow.id))) continue;
      const missing = words.filter((word) => !title.includes(word) && !project.includes(word));
      // Generated steps keep their words with the conversation, so those boards are read as they are shown.
      const rows = words.some((word) => said.get(word)!.has(flow.id)) ? this.shown(flow.id) :
        [...new Map(words.flatMap((word) => [...nodes.get(word)!.get(flow.id) ?? []].map((node) => [node.id, node] as const))).values()];
      const hits = rows.flatMap((node) => {
        const label = plain(node.displayTitle ?? node.title), more = [node.answer ?? '', ideaText(node.body)].join('\n').trim(), all = label + '\n' + plain(more);
        const matched = words.filter((word) => all.includes(word)).length;
        if (!matched) return [];
        const at = words.map((word) => plain(more).indexOf(word)).find((i) => i >= 0);
        const inTitle = words.some((word) => label.includes(word));
        return [{ id: node.id, title: node.displayTitle ?? node.title, score: matched * 2 + Number(inTitle),
          ...(!inTitle && at !== undefined && { text: (at > 18 ? '…' : '') + more.slice(Math.max(0, at - 18), at + 60).replace(/\s+/g, ' ') }) }];
      }).sort((a, b) => b.score - a.score);
      // The narrowing above looks at the stored form. Only words a person can read count.
      if (missing.some((word) => !hits.length || !rows.some((node) => plain([node.displayTitle ?? node.title, node.answer ?? '', ideaText(node.body)].join('\n')).includes(word)))) continue;
      found.push({ id: flow.id, nodes: hits.slice(0, MOST_HITS).map(({ score, ...hit }) => hit), rank: missing.length ? 1 : title.startsWith(words[0]) ? 3 : 2 });
    }
    // Array order is by last edit, and sorting keeps it within one rank.
    found.sort((a, b) => b.rank - a.rank);
    return { boards: found.slice(0, MOST_BOARDS).map(({ rank, ...hit }) => hit), more: found.length > MOST_BOARDS };
  }
  private shown(id: string) {
    const doc = this.store.doc(id);
    return doc ? boardCaptions(doc, this.store.setting(`brain:${id}`)?.turns ?? []).nodes : [];
  }
}

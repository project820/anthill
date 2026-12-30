import { submarineFacts } from '@aflow/core';
import { getAppLocale, ui } from './i18n.ts';
import { cite, citeRo } from './submarineIntent.ts';
import { kindLabels } from './labels.ts';
import { pairOf } from './submarinePlace.ts';
import { graphOf, mentioned, type BoardView, type Past, type Utterance } from './submarineTarget.ts';

/** Answers from the open board alone: its nodes, its lines and what Submarine did. No model is asked, so nothing leaves and nothing is made up. */
export interface Answer { say: string; nodes: string[]; /** What the next "그거" is about, when that is not the one node that is shown. Several: it has to be asked which. */ about?: string[]; /** The node that was asked about, and those next to it that were told. */ told?: string[] }
export interface Progress extends Past {
  /** What was saved in this session, oldest first. */
  done: { summary: string; nodes: string[] }[];
  /** The preview that waits for the button. */
  card?: string;
  waiting: number;
}

const SHOWN = 12;
const count = (value: number) => value.toLocaleString(getAppLocale());
const quoted = (title: string) => ui('‘{0}’', title);
const list = (titles: string[]) => {
  const shown = titles.slice(0, SHOWN).map(quoted).join(ui(', '));
  if (titles.length <= SHOWN) return shown;
  return titles.length === SHOWN + 1 ? ui('{0} 외 1개', shown) : ui('{0} 외 {1}개', shown, count(titles.length - SHOWN));
};

/** A short question about the lines and nothing else: "이 다음은 뭐야", "이전은", "어디랑 이어져 있어". Only such a one is sure to be answered from the board alone. */
const ASKS = new RegExp('^(?:그럼|그러면|근데|혹시|이거|이것|이건|이게|여기|요기|저거|저건|저기|거기|그거|그것|그건|그게|이|그|저|둘|두|개|바로|맨|노드|로드|단계|항목|것들?|거|게|선|전체|전부|모두|총|현재|지금|보드|흐름|' +
  '사이|중간|다음|뒤|이후|앞|이전|전|처음|시작|첫|끝|마지막|이어진|이어져|연결된|연결돼|연결되어|연결|' +
  '뭐뭐|뭐|무엇|무슨|어디|어떤|어느|누구|몇|있는지|있는|있어|있지|있나|있니|있을까|나와|가|와|와|오지|오나|야|지|예요|이에요|이야|인지|인가|인데|이지|이고|말해|알려|보여|줘|주세요|돼|되|요|' +
  '에서|에는|에|엔|으로|로|이랑|랑|하고|과|의|은|는|이|가|을|를|도|까지|[,.?!])+$');
const RELATES = /다음|뒤|이후|앞|이전|(?:^|\s)(?:그\s*)?전(?:은|에|엔)|사이|중간|이어|연결|처음|시작|첫|끝|마지막|몇\s*(?:개|단계)/;
/** The answer to such a question. Nothing when it asks for more than the lines tell, or is not over yet. */
export function relation(said: Utterance, board: BoardView, at: Progress): Answer | undefined {
  const rest = mentioned(said, board, at).rest.replace(/\s+/g, ' ').trim();
  if (!RELATES.test(rest) || !rest.split(' ').every(word => ASKS.test(word)) || !/뭐|무엇|무슨|어디|어떤|어느|몇|있[어지나니을]|알려|말해|보여|야$|\?|(?:은|는|엔)[\s.?]*$/.test(rest)) return;
  return answerBoard(said, board, at);
}

/** live: it is still being said, so a place may be guessed. */
export function answerBoard(said: Utterance, board: BoardView, at: Progress, live = false): Answer | undefined {
  const found = mentioned(said, board, at), { rest, pointed } = found, unsure = live ? [] : found.unsure, ids = unsure.length ? found.ids.filter(id => !unsure.includes(id)) : found.ids, graph = graphOf(board);
  // Recognition writes 로드 for 노드. The titles are no longer in here.
  const text = rest.replace(/\s+/g, ' ').replace(/(?<![가-힣])로드(?=$|[^가-힣]|[가이는은를을도의])/g, '노드');
  const nodes = board.nodes, lines = board.edges?.every(edge => edge.source && edge.target) ? board.edges as { id: string; source: string; target: string }[] : undefined;
  const name = (id: string) => nodes.find(node => node.id === id)?.title || ui('제목 없음');
  const ko = getAppLocale() === 'ko';
  const nameWith = (id: string, closed: string, open: string) => ko ? cite(name(id), closed, open) : quoted(name(id));
  const routeOf = (ids: string[]) => ids.map(id => quoted(name(id))).join(' → ');
  const connected = (ids: string[]) => ids.length === 1 ? nameWith(ids[0], '이', '가') : list(ids.map(name));
  const known = (ids: string[]) => [...new Set(ids)].filter(id => nodes.some(node => node.id === id));
  const after = (id: string) => known([...graph?.focus(id)?.after ?? []]);
  const before = (id: string) => known([...graph?.focus(id)?.before ?? []]);
  const blind: Answer = { say: ui('선의 연결 정보를 읽지 못해 답할 수 없습니다.'), nodes: ids };
  const which: Answer = unsure.length > 1 ? { say: ui('{0} 가운데 어느 노드인지 이름을 말해 주세요.', list(unsure.map(name))), nodes: unsure, about: unsure } : { say: ui('어느 노드인지 모르겠습니다. 노드를 가리키면서 말하거나 이름을 말해 주세요.'), nodes: [] };
  const about = ids[0] ?? (pointed ? undefined : at.last && known([at.last])[0]);

  if (/어디까지|지금까지|여태|방금\s*(?:뭐|뭘)|(?:뭐|뭘)\s*(?:했|한\s*거)/.test(text)) {
    const { done, card, waiting } = at, last = done.at(-1);
    return { nodes: known(last?.nodes ?? []).slice(-1), say: [
      last ? ui(done.length === 1 ? '이번에 1가지를 저장했습니다. 마지막은 ‘{0}’입니다.' : '이번에 저장한 것은 {1}가지입니다. 마지막은 ‘{0}’입니다.', last.summary, count(done.length)) : ui('이번에 켠 뒤로 아직 저장한 것이 없습니다.'),
      card && ui('‘{0}’ 미리보기가 확정을 기다립니다.', card),
      waiting > 0 && (waiting === 1 ? ui('이어서 할 일이 한 개 있습니다.') : ui('이어서 할 일이 {0}개 있습니다.', count(waiting))),
      board.edges ? ui('보드에는 노드 {0}개, 선 {1}개가 있습니다.', count(nodes.length), count(board.edges.length)) :
        ui('보드에는 노드 {0}개가 있습니다.', count(nodes.length))].filter(Boolean).join(' ') };
  }
  if (/사이|중간/.test(text)) {
    const pair = ids.length > 1 ? { ids: ids.slice(0, 2) } : pairOf(said, board, at);
    if (!graph) return blind;
    if (!('ids' in pair)) return { say: ui('어느 두 노드 사이인지 모르겠습니다. 두 이름을 말하거나 둘을 함께 가리켜 주세요.'), nodes: ids };
    const [a, b] = pair.ids, way = graph.path(a, b) ?? graph.path(b, a), through = way?.length ? [way[0].source, ...way.map(edge => edge.target)] : undefined;
    if (!through) return { nodes: [a, b], about: [a, b], say: ui('{0} {1} 이어져 있지 않습니다.', nameWith(a, '과', '와'), nameWith(b, '은', '는')) };
    const inner = through.slice(1, -1), many = through.slice(0, -1).some(id => after(id).length > 1);
    const start = nameWith(through[0], '과', '와'), end = quoted(name(through.at(-1)!));
    const say = inner.length === 1 ? ui('{0} {1} 사이에는 {2} 있습니다.', start, end, connected(inner)) :
      inner.length > 1 ? ui('{0} {1} 사이에는 {2} {3}개가 있습니다.', start, end, connected(inner), count(inner.length)) :
        ui('{0}로 바로 이어져 있고, 사이에 다른 노드는 없습니다.', routeOf(through));
    return { nodes: through, about: [a, b], say: inner.length && many ? say + ' ' + ui('중간에 갈래가 있어 가장 짧은 길로 답했습니다.') : say };
  }
  if (ids.length > 1 && /이어|연결/.test(text)) {
    const [from, to] = ids, fact = graph && submarineFacts(graph, from, to);
    if (fact?.kind !== 'relation') return blind;
    // A line between the two is not the same as a way that leads there over others.
    const direct = fact.direct.length ? fact.direct : fact.reverse, route = direct.length ? direct.slice(0, 1) : fact.path ?? fact.reversePath, way = route?.length ? [route[0].source, ...route.map(line => line.target)] : undefined;
    const shown = way ? routeOf(way) : '';
    return way ? { nodes: way, say: direct.length ? ui('{0} 순서로 바로 이어져 있습니다.', shown) : ui('두 노드는 바로 이어져 있지 않습니다. {0} 순서로 거쳐서 이어집니다.', shown) } :
      { nodes: [from, to], say: ui('‘{0}’에서 ‘{1}’까지 이어진 길이 없습니다.', name(from), name(to)) };
  }
  if (/안\s*(?:이어|연결|돼)|(?:이어|연결)\S*\s*(?:안|않)|끊|떨어져|빠진|빠졌|빠뜨|부족/.test(text)) {
    if (!lines) return blind;
    const alone = nodes.filter(node => node.kind !== 'group' && !after(node.id).length && !before(node.id).length);
    const gap = /빠진|빠졌|빠뜨|부족/.test(text) ? ' ' + ui('내용이 빠졌는지는 보드만 보고 판단하지 못합니다.') : '';
    const say = !alone.length ? ui('선이 하나도 없는 노드는 없습니다.') :
      alone.length === 1 ? ui('선이 하나도 없는 노드는 1개입니다. {0}.', list(alone.map(node => node.title || ui('제목 없음')))) :
        ui('선이 하나도 없는 노드는 {0}개입니다. {1}.', count(alone.length), list(alone.map(node => node.title || ui('제목 없음'))));
    return { nodes: alone.slice(0, SHOWN).map(node => node.id), say: say + gap };
  }
  // Only one side was asked about: "뒤로 뭐가 이어져", "어디로 이어져".
  const onward = /다음|뒤|이후|(?:어디|뭐|무엇|어느\s*\S+)(?:으로|로)(?=\s|$)/.test(text), back = /앞|이전|전에|(?:^|\s)전(?:은|엔)|(?:어디|뭐|무엇|어느\s*\S+)(?:에서|서)(?=\s|$)/.test(text), oneSided = onward !== back;
  if (!oneSided && /이어|연결/.test(text) && /뭐|뭘|어디|어떤|어느|무엇|무슨|누구|있|알려|보여|\?/.test(text) && (about || pointed)) {
    if (!about) return which;
    if (!graph) return blind;
    const ins = before(about), outs = after(about);
    const subject = nameWith(about, '은', '는');
    const say = ins.length && outs.length ? ui('{0} 앞의 {1}, 뒤의 {2} 노드와 이어져 있습니다.', subject, list(ins.map(name)), list(outs.map(name))) :
      ins.length ? ui('{0} 앞의 {1} 노드와 이어져 있습니다.', subject, list(ins.map(name))) :
        outs.length ? ui('{0} 뒤의 {1} 노드와 이어져 있습니다.', subject, list(outs.map(name))) :
          ui('{0} 이어진 노드가 없습니다.', subject);
    return { nodes: known([about, ...ins, ...outs]), about: [about], told: known([about, ...ins, ...outs]), say };
  }
  if (/지우|지워|삭제|없애|빼면|없으면|없어도|없어지/.test(text)) {
    if (!about) return which;
    if (!lines) return blind;
    const ins = before(about), outs = after(about), cut = lines.filter(edge => edge.source === about || edge.target === about).length;
    const inside = nodes.filter(node => node.group === about).length;
    return { nodes: known([about, ...ins, ...outs]), say: [
      !cut ? ui('‘{0}’ 노드를 지우면 사라지는 선은 없습니다.', name(about)) :
        cut === 1 ? ui('‘{0}’ 노드를 지우면 선 1개도 함께 사라집니다.', name(about)) :
          ui('‘{0}’ 노드를 지우면 선 {1}개도 함께 사라집니다.', name(about), count(cut)),
      ins.length && outs.length ? ui('앞의 {0}에서 뒤의 {1} 가는 길이 끊깁니다.', list(ins.map(name)),
        ko ? outs.length > 1 ? list(outs.map(name)) + ' 쪽으로' : citeRo(name(outs[0])) : list(outs.map(name))) :
        ins.length ? ui('앞의 {0}에서 이어지던 다음 단계가 없어집니다.', list(ins.map(name))) :
          outs.length ? ui('뒤의 {0}에 들어오던 선이 없어집니다.', list(outs.map(name))) : '',
      inside > 0 && (inside === 1 ? ui('안에 있던 노드 1개는 밖으로 나옵니다.') : ui('안에 있던 노드 {0}개는 밖으로 나옵니다.', count(inside))),
      ui('아직 지우지 않았습니다. 지우기는 보드에서 직접 해 주세요.')].filter(Boolean).join(' ') };
  }
  if (onward || (back && !(/뭐|무엇|어디/.test(text) && !/앞|이전|전|이어|연결|오|와|들어/.test(text)))) {
    const next = onward, several = ids.length ? [] : unsure.length > 1 ? unsure : !pointed && !about ? known(at.near ?? []) : [];
    if (several.length > 1 && several.length <= 4 && lines) {
      const all = several.map(id => ({ id, found: next ? after(id) : before(id) }));
      const details = all.map(item => ui(next ? '‘{0}’ 다음은 {1}' : '‘{0}’ 앞은 {1}', name(item.id), item.found.length ? list(item.found.map(name)) : ui('없음'))).join(ui(', '));
      return { nodes: known(all.flatMap(item => item.found)), about: known(all.flatMap(item => item.found)), say: ui('{0}입니다.', details) };
    }
    if (!about) return which;
    if (!lines) return blind;
    const found = next ? after(about) : before(about);
    const key = next ? !found.length ? '‘{0}’ 다음에는 이어진 노드가 없습니다.' :
      found.length === 1 ? '‘{0}’ 다음에는 {1} 있습니다.' : '‘{0}’ 다음에는 {1} {2}개가 있습니다.' :
      !found.length ? '‘{0}’ 앞에는 이어진 노드가 없습니다.' :
        found.length === 1 ? '‘{0}’ 앞에는 {1} 있습니다.' : '‘{0}’ 앞에는 {1} {2}개가 있습니다.';
    return { nodes: found.length ? found : [about], about: found.length ? found : [about], told: [about, ...found], say: ui(key, name(about), connected(found), count(found.length)) };
  }
  if (/처음|시작|첫|마지막|끝/.test(text) && !ids.length) {
    if (!lines) return blind;
    if (/처음|시작|첫/.test(text) && /마지막|끝/.test(text)) {
      const [starts, stops] = [graph?.starts ?? [], graph?.ends ?? []];
      return { nodes: known([...starts, ...stops]).slice(0, SHOWN), about: known([...starts, ...stops]), say: starts.length || stops.length ? ui('흐름의 처음은 {0}, 끝은 {1}입니다.', list(starts.map(name)), list(stops.map(name))) : ui('선으로 이어진 흐름이 없습니다.') };
    }
    const first = /처음|시작|첫/.test(text), ends = nodes.filter(node => (first ? !before(node.id).length && after(node.id).length : !after(node.id).length && before(node.id).length));
    return { nodes: ends.slice(0, SHOWN).map(node => node.id), say: ends.length ? ui(first ? '흐름의 처음은 {0}입니다.' : '흐름의 끝은 {0}입니다.', list(ends.map(node => name(node.id)))) : ui('선으로 이어진 흐름이 없습니다.') };
  }
  if (!ids.length && !pointed && /노드|단계|항목|메모|보드|전체|전부/.test(text) && /어떤|무슨|뭐|몇|있|전체|전부|보여|알려|설명|요약/.test(text)) {
    const notes = /메모/.test(text), some = notes ? nodes.filter(node => node.kind === 'note') : nodes;
    const key = notes ? !some.length ? '메모는 없습니다.' : some.length === 1 ? '메모는 1개입니다. {1}.' : '메모는 {0}개입니다. {1}.' :
      !some.length ? '노드는 없습니다.' : some.length === 1 ? '노드는 1개입니다. {1}.' : '노드는 {0}개입니다. {1}.';
    return { nodes: some.slice(0, SHOWN).map(node => node.id), say: ui(key, count(some.length), list(some.map(node => name(node.id)))) };
  }
  if (about && /뭐|뭘|무엇|무슨|어디|어떤|설명|내용|보여|알려|요약|적혀/.test(text) && /뭐(?:야|지|예요|라고|가)|뭔지|무엇|무슨|어디|어떤|설명|내용|보여|알려|요약|적혀/.test(text) && !/실행|비용|얼마|왜/.test(text)) {
    const node = nodes.find(item => item.id === about)!, body = node.body?.trim(), ins = before(about), outs = after(about);
    const content = body ? ui('내용은 “{0}”입니다.', body.length > 120 ? body.slice(0, 120) + '…' : body) : ui('적힌 내용은 없습니다.');
    const edges = ins.length && outs.length ? ui('앞에는 {0} 뒤에는 {1} 노드가 있습니다.', list(ins.map(name)), list(outs.map(name))) :
      ins.length ? ui('앞에는 {0} 노드가 있습니다.', list(ins.map(name))) :
        outs.length ? ui('뒤에는 {0} 노드가 있습니다.', list(outs.map(name))) : '';
    return { nodes: [about], say: [ui('{0} {1}입니다.', nameWith(about, '은', '는'), kindLabels[node.kind as keyof typeof kindLabels] ?? ui('노드')), content, edges].filter(Boolean).join(' ') };
  }
  return undefined;
}

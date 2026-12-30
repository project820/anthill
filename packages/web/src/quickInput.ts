import { ui } from './i18n.ts';
import type { AppLocale, AssistantMessage, Flow } from '@aflow/core';
import type { NodeAddRequest } from './api.ts';

type QuickNodeAdd = { kind: 'add'; title?: string };
type QuickNodeInput = QuickNodeAdd | { kind: 'invalid-command' } | null;
type Grammar = { empty: RegExp; explicitName?: RegExp; names: readonly RegExp[]; integrations: readonly RegExp[]; ambiguous: RegExp };

const aliases = new Set(['/노드', '/node', '/ノード', '/节点', '/節點', '/nodo', '/nœud', '/noeud']);
const quotedTitle = /^(?:“([^”\r\n]+)”|‘([^’\r\n]+)’|"([^"\r\n]+)"|'([^'\r\n]+)'|「([^」\r\n]+)」|『([^』\r\n]+)』|«([^»\r\n]+)»)$/u;
const plainTitle = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} \t&+_()·-]*$/u;
/** "3 노드 추가" can ask for three of them. */
const onlyDigits = /^\s*\d+\s*$/u;
/** In a sentence these are about when to add it. After "/노드" they are part of a name. */
const koreanOrder = /(?:^|\s)(?:먼저|나중)(?=에|에는|은|는|도|\s|$)|취소해(?=\s|$)/u;
const lineBreak = /[\r\n\u2028\u2029]/u;

const grammar: Record<AppLocale, Grammar> = {
  ko: {
    empty: /^(?:새(?:로운)?\s+)?노드(?:를)?(?:\s+하나)?\s+추가(?:\s*해(?:\s*(?:줘|주세요))?|하세요)?$/u,
    names: [/^(.+?)\s+노드(?:를)?\s+추가(?:\s*해(?:\s*(?:줘|주세요))?|하세요)?$/u],
    integrations: [
      /^노드(?:를)?(?:\s+하나)?\s+추가하고\s*,?\s+(?:거기에\s+)?(.+?)\s+연동(?:\s*해(?:\s*(?:줘|주세요))?|하세요|(?:을)?\s+해야\s*해)?$/u,
      /^(.+?)\s+연동\s+노드(?:를)?\s+추가(?:\s*해(?:\s*(?:줘|주세요))?|하세요)?$/u,
    ],
    ambiguous: /(?:하고|보내고|가져오고|받고|한\s*뒤|한\s*다음|말고|해\s*줘|해\s*주세요|하지\s*마|하세요|해야\s*해|할까|가져와|보내줘)(?=\s|$)|(?:^|\s)(?:혹시|가능하면|대신|그리고|또는|및|여러|다음|후|전|이후|이전|사이|앞|뒤|옆|위|아래|왼쪽|오른쪽|노드(?:랑|와|과|에|를)?|(?:\d+|한|두|세|네)\s*(?:개|번째))(?=에|에는|으로|부터|까지|쪽|로|은|는|도|만|\s|$)/u,
  },
  en: {
    empty: /^(?:please\s+)?(?:add|create)\s+(?:(?:a|one)\s+(?:new\s+)?)?node$/iu,
    names: [
      /^(?:please\s+)?(?:add|create)\s+(?:a|one)\s+node\s+(?:named|called)\s+(.+)$/iu,
      /^(?:please\s+)?(?:add|create)\s+(?:a|an|one)\s+(.+?)\s+node$/iu,
    ],
    integrations: [
      /^(?:please\s+)?(?:add|create)\s+an?\s+integration node for\s+(.+)$/iu,
      /^(?:please\s+)?(?:add|create)\s+(?:a|an|one)\s+(.+?)\s+integration node$/iu,
    ],
    ambiguous: /\b(?:and|or|then|also|not|no|never|cancel|abort|unless|if|instead|before|after|between|below|above|behind|next|previous|another|extra|new|second|third|first|last|each|both|two|three|multiple|several|every|all|nodes?|add|create|delete|remove|connect|send|run|execute|only|please|called|named|with|for|this|that)\b/iu,
  },
  ja: {
    empty: /^(?:新しい\s*)?ノードを?(?:\s*(?:1|１|一)\s*つ)?\s*追加(?:して(?:ください)?)?$/u,
    names: [
      /^(.+?)\s*(?:という(?:名前の)?|の)\s*ノードを?\s*追加(?:して(?:ください)?)?$/u,
      /^(.+?)\s*ノードを?\s*追加(?:して(?:ください)?)?$/u,
    ],
    integrations: [/^(.+?)\s*(?:の)?(?:連携|連動)\s*ノードを?\s*追加(?:して(?:ください)?)?$/u],
    ambiguous: /ノード|追加|削除|取り消|取消|キャンセル|連携して|実行|送信|しない|しなく|しなけれ|やめて|ではなく|または|および|それとも|かつ|と一緒|と別|さらに|その後|の前|の後|の隣|の間|横に|次に|まず|もし|なら|場合|[2-9２-９二三四五六七八九]\s*(?:つ|個)|複数|[＆＋]|[^\s]+と[^\s]+/u,
  },
  'zh-Hans': {
    empty: /^(?:请\s*)?(?:添加|新建|新增|创建)\s*(?:(?:一|1)\s*个\s*)?(?:新\s*)?节点$/u,
    explicitName: /^(?:请\s*)?(?:添加|新建|新增|创建)\s*(?:(?:一|1)\s*个\s*)?(?:名为|命名为|叫作|叫)\s*(.+?)\s*(?:的)?节点$/u,
    names: [/^(?:请\s*)?(?:添加|新建|新增|创建)\s*(?:(?:一|1)\s*个\s*)?(.+?)\s*节点$/u],
    integrations: [
      /^(?:请\s*)?(?:添加|新建|新增|创建)\s*(?:(?:一|1)\s*个\s*)?(.+?)\s*(?:集成|整合|联动)\s*节点$/u,
      /^(?:请\s*)?为\s*(.+?)\s*(?:添加|新建|新增|创建)\s*(?:(?:一|1)\s*个\s*)?(?:集成|整合|联动)\s*节点$/u,
    ],
    ambiguous: /节点|添加|新建|新增|创建|删除|取消|撤销|不要|别|并|或者|或|以及|与|和|同时|然后|再|之前|之后|旁边|之间|先|如果|的话|可以|能否|发送|运行|执行|一个|多个|几个|[2-9２-９二两三四五六七八九]\s*(?:个|种|类)/u,
  },
  'zh-Hant': {
    empty: /^(?:請\s*)?(?:新增|加入|建立|添加)\s*(?:(?:一|1)\s*個\s*)?(?:新\s*)?節點$/u,
    explicitName: /^(?:請\s*)?(?:新增|加入|建立|添加)\s*(?:(?:一|1)\s*個\s*)?(?:名為|命名為|叫作|叫)\s*(.+?)\s*(?:的)?節點$/u,
    names: [/^(?:請\s*)?(?:新增|加入|建立|添加)\s*(?:(?:一|1)\s*個\s*)?(.+?)\s*節點$/u],
    integrations: [
      /^(?:請\s*)?(?:新增|加入|建立|添加)\s*(?:(?:一|1)\s*個\s*)?(.+?)\s*(?:整合|串接|連動)\s*節點$/u,
      /^(?:請\s*)?為\s*(.+?)\s*(?:新增|加入|建立|添加)\s*(?:(?:一|1)\s*個\s*)?(?:整合|串接|連動)\s*節點$/u,
    ],
    ambiguous: /節點|新增|加入|建立|添加|刪除|取消|復原|不要|別|並|或者|或|以及|與|和|同時|然後|再|之前|之後|旁邊|之間|先|如果|的話|可以|能否|傳送|執行|一個|多個|幾個|[2-9２-９二兩三四五六七八九]\s*(?:個|種|類)/u,
  },
  es: {
    empty: /^(?:por favor,\s*)?(?:añade|añada|añadir|agrega|agregue|crea|cree|crear)\s+(?:un\s+(?:nuevo\s+)?)?nodo$/iu,
    names: [
      /^(?:por favor,\s*)?(?:añade|añada|añadir|agrega|agregue|crea|cree|crear)\s+un\s+nodo\s+(?:llamado|titulado|con el nombre de|de)\s+(.+)$/iu,
      /^(?:por favor,\s*)?(?:añade|añada|añadir|agrega|agregue|crea|cree|crear)\s+un\s+nodo\s+([«“‘"'].+)$/iu,
    ],
    integrations: [/^(?:por favor,\s*)?(?:añade|añada|añadir|agrega|agregue|crea|cree|crear)\s+un\s+nodo\s+de\s+integración\s+(?:para|con|de)\s+(.+)$/iu],
    ambiguous: /(?:^|\s)(?:y|e|o|u|ni|no|nunca|cancelar|cancela|deshacer|si|luego|después|antes|entre|tras|debajo|encima|junto|además|otro|primero|segundo|varios|dos|tres|todos|cada|nodos?|añade|añadir|agrega|crear|crea|borra|elimina|ejecuta|conecta|envía|para|con|sin|integración)(?=\s|$)/iu,
  },
  fr: {
    empty: /^(?:merci de\s+)?(?:ajoute|ajoutez|ajouter|crée|créez|créer)\s+un\s+(?:nouveau\s+)?n(?:œ|oe)ud$/iu,
    names: [
      /^(?:merci de\s+)?(?:ajoute|ajoutez|ajouter|crée|créez|créer)\s+un\s+n(?:œ|oe)ud\s+(?:nommé|appelé|intitulé|de)\s+(.+)$/iu,
      /^(?:merci de\s+)?(?:ajoute|ajoutez|ajouter|crée|créez|créer)\s+un\s+n(?:œ|oe)ud\s+([«“‘"'].+)$/iu,
    ],
    integrations: [/^(?:merci de\s+)?(?:ajoute|ajoutez|ajouter|crée|créez|créer)\s+un\s+n(?:œ|oe)ud\s+d[’']intégration\s+(?:pour|avec)\s+(.+)$/iu],
    ambiguous: /(?:^|\s)(?:et|ou|ni|pas|jamais|sans|annule|annuler|si|puis|ensuite|après|avant|entre|derrière|près|autre|premier|deuxième|plusieurs|deux|trois|tous|chaque|n(?:œ|oe)uds?|ajoute|ajouter|crée|créer|supprime|efface|exécute|lance|relie|envoie|pour|avec)(?=\s|$)/iu,
  },
};

/** signs: "&" and "+" may be part of the name, like in "R&D". They stand for another request in some languages. */
function readTitle(value: string, blocks: readonly RegExp[], signs = false) {
  const text = value.trim();
  const quoted = text.match(quotedTitle)?.slice(1).find((title) => title !== undefined)?.trim();
  if (quoted) return quoted;
  const normalized = text.normalize('NFC');
  if (plainTitle.test(text) && text.split(/\s+/).length <= 3 && (signs || !/[&+]/u.test(text))
    && !blocks.some(block => block.test(normalized))) return text;
}

export function quickNodeInput(body: string, intent: AssistantMessage['intent']): QuickNodeInput {
  const text = body.trim();
  const first = /^\S+/u.exec(text)?.[0] ?? '';
  const alias = first.normalize('NFC').toLowerCase();
  const command = aliases.has(alias);
  if (text.length > 256 || lineBreak.test(text)) return command ? { kind: 'invalid-command' } : null;
  if (command) {
    const argument = text.slice(first.length).trim();
    if (!argument) return { kind: 'add' };
    // What follows "/노드" is a name, so "Next step" and "2026" are names too. Only Korean words can still make it a request.
    const korean = alias === '/노드';
    const title = !korean && onlyDigits.test(argument) ? undefined
      : readTitle(argument, korean ? [grammar.ko.ambiguous] : Object.values(grammar).map(row => row.ambiguous), korean);
    return title ? { kind: 'add', title } : { kind: 'invalid-command' };
  }
  if (intent !== 'chat') return null;
  // Match only closed, affirmative forms. Anything else goes to the ordinary request interpreter.
  const sentence = text.replace(/[.!。！]$/u, '').trimEnd();
  for (const row of Object.values(grammar)) {
    const { empty, explicitName, names, integrations, ambiguous } = row, signs = row === grammar.ko, blocks = signs ? [ambiguous, koreanOrder] : [ambiguous];
    if (empty.test(sentence)) return { kind: 'add' };
    const explicit = explicitName?.exec(sentence)?.[1];
    const service = explicit === undefined
      ? integrations.map(pattern => pattern.exec(sentence)?.[1]).find(value => value !== undefined)
      : undefined;
    if (service !== undefined) {
      const title = onlyDigits.test(service) ? undefined : readTitle(service, blocks, signs);
      return title ? { kind: 'add', title: ui('{0} 연동', title) } : null;
    }
    const name = explicit ?? names.map(pattern => pattern.exec(sentence)?.[1]).find(value => value !== undefined);
    if (name !== undefined) {
      const title = onlyDigits.test(name) ? undefined : readTitle(name, blocks, signs);
      return title ? { kind: 'add', title } : null;
    }
  }
  return null;
}

export function quickNodeRequest(flow: Pick<Flow, 'id' | 'rev'>, input: QuickNodeAdd, anchor?: string): NodeAddRequest {
  // Never turn a UI command ("add a node") into instructions to create another node during a run.
  return { flow_id: flow.id, base_rev: flow.rev, title: input.title, agent: 'manual', anchor: anchor ?? 'root' };
}

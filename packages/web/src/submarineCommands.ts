import type { AppLocale } from '@aflow/core';
import type { Intent, Ref } from './submarineIntent.ts';

export type CommandLocale = Exclude<AppLocale, 'ko'>;
export const usesCommands = (locale?: AppLocale): locale is CommandLocale => !!locale && locale !== 'ko';

type Control = 'save' | 'yes' | 'cancel' | 'stop' | 'undo' | 'redo' | 'wait' | 'no';
interface Grammar {
  controls: Record<Control, string>;
  points: string;
  instead: string;
  keeps: string;
  connect: readonly RegExp[];
  connectionStart: RegExp;
  note: RegExp;
  step: RegExp;
  after: RegExp;
  before: RegExp;
  insert: RegExp;
  rename: RegExp;
}

const grammar: Record<CommandLocale, Grammar> = {
  en: {
    controls: {
      save: 'save|save (?:it|this|the proposal|this proposal)|confirm|confirm (?:it|the edit|the proposal)|apply|apply (?:it|the edit|the proposal|this change)',
      yes: 'yes|okay|ok|sure', cancel: 'cancel|cancel (?:it|this|the edit|the proposal|this proposal)|discard (?:it|this|the proposal|this proposal)|reject (?:the|this) proposal|never mind',
      stop: 'stop|stop now|stop (?:working|answering)|stop the conversation', undo: 'undo|undo (?:it|that|the (?:last )?(?:change|edit))',
      redo: 'redo|redo (?:it|that|the (?:last )?(?:change|edit))', wait: 'wait|hold on|one moment', no: 'no|no thanks|that[’\']s wrong|not that',
    },
    points: 'this one|that one|this node|that node|over here|over there|here|there|this|that',
    instead: '^(?:actually[, ]+|no[, ]+|instead[, ]+|instead of (?:that|this|the proposal)[, ]+)',
    keeps: '^(?:please )?(?:do not|don[’\']t) (?:cancel|stop|undo|save|confirm|apply)(?: (?:it|this|the proposal))?$',
    connect: [/^(?:connect|link) (?:from )?(?<from>.+?) to (?<to>.+)$/iu, /^from (?<from>.+?) to (?<to>.+?) (?:connect|link)(?: them)?$/iu],
    connectionStart: /^(?:connect|link) (?:from )?.{1,80} to$/iu,
    note: /^(?:add|create|make|write) (?:a )?note(?: (?:called|named|with the title))? (?<title>.+)$/iu,
    step: /^(?:add|create|make) (?:a )?(?:node|step) (?:called|named|with the title) (?<title>.+)$/iu,
    after: /^(?:add|create|insert) (?:(?:a )?(?:node|step) (?:called |named )?)?(?<title>.+?) after (?<at>.+)$/iu,
    before: /^(?:add|create|insert) (?:(?:a )?(?:node|step) (?:called |named )?)?(?<title>.+?) before (?<at>.+)$/iu,
    insert: /^(?:add|insert) (?:(?:a )?(?:node|step) (?:called |named )?)?(?<title>.+?) between (?<from>.+?) and (?<to>.+)$/iu,
    rename: /^rename (?<at>.+?) to (?<title>.+)$/iu,
  },
  ja: {
    controls: {
      save: '保存|保存して|確定|確定して|適用|適用して|(?:これ|この変更|この提案|提案|変更)を(?:保存|確定|適用)(?:して)?',
      yes: 'はい|うん|オーケー|了解|いいです', cancel: 'キャンセル(?:して)?|取り消し|取り消して|(?:この|その)?提案を(?:キャンセル(?:して)?|取り消して|却下して)',
      stop: '止めて|やめて|ストップ|停止(?:して)?|(?:作業|回答|会話)を(?:止めて|中止して)', undo: '元に戻して|元に戻す|(?:直前|最後)の(?:変更|編集)を(?:取り消して|元に戻して)',
      redo: 'やり直して|再適用(?:して)?|もう一度適用して', wait: '待って|ちょっと待って|ちょっと待ってね', no: 'いいえ|違います|違う|それじゃない',
    },
    points: 'こっち|そっち|あっち|このノード|そのノード|あのノード|ここ|そこ|あそこ|これ|それ|あれ',
    instead: '^(?:訂正します|いや|いいえ|違う|それ(?:じゃなくて|ではなく))[,、\\s]*',
    keeps: '^(?:(?:これ|提案)を)?(?:取り消さないで|キャンセルしないで|止めないで|保存しないで|戻さないで)$',
    connect: [/^(?<from>.+?)から(?<to>.+?)へ(?:つないで|繋いで|接続して|つなげて)$/u, /^(?<from>.+?)から(?<to>.+?)に(?:つないで|繋いで|接続して|つなげて)$/u],
    connectionStart: /^.{1,80}から$/u,
    note: /^(?<title>.+?)というメモを(?:追加して|作って|書いて)$/u,
    step: /^(?<title>.+?)という(?:ノード|ステップ)を(?:追加して|作って)$/u,
    after: /^(?<at>.+?)の(?:後|あと|次)に(?<title>.+?)(?:という(?:ノード|ステップ))?を(?:追加して|入れて|作って)$/u,
    before: /^(?<at>.+?)の前に(?<title>.+?)(?:という(?:ノード|ステップ))?を(?:追加して|入れて|作って)$/u,
    insert: /^(?<from>.+?)と(?<to>.+?)の間に(?<title>.+?)(?:という(?:ノード|ステップ))?を(?:追加して|入れて|挿入して)$/u,
    rename: /^(?<at>.+?)の名前を(?<title>.+?)に(?:変えて|変更して)$/u,
  },
  'zh-Hans': {
    controls: {
      save: '保存|确认|应用|(?:保存|确认|应用)(?:这个|此)?(?:提案|修改|更改)',
      yes: '是|是的|好|好的|可以|对', cancel: '取消|取消(?:这个|该|此)?(?:提案|修改|更改|预览)|撤销(?:这个|该|此)?提案|拒绝(?:这个|该|此)?提案|算了',
      stop: '停止|停下|停一下|停止(?:工作|回答|对话)|别继续', undo: '撤销|撤回|撤销(?:刚才|上次|上一项)的?(?:修改|更改|编辑|操作)|还原(?:上一次)?(?:修改|编辑)',
      redo: '重做|恢复刚才的修改|重新应用', wait: '等等|等一下|稍等', no: '不是|不对|不行|不要这个',
    },
    points: '这个节点|那个节点|这里|那里|这边|那边|这个|那个|这儿|那儿',
    instead: '^(?:我改一下|说错了|不对|不是|不要这个|改为)[,，、\\s]*',
    keeps: '^(?:请)?(?:不要|别)(?:取消|停止|撤销|保存|确认|应用)(?:(?:这个|该)?(?:提案|修改))?$',
    connect: [/^(?:把|将|从)?(?<from>.+?)(?:连接到|连到|接到)(?<to>.+)$/u, /^从(?<from>.+?)(?:到|往)(?<to>.+?)(?:接上|连起来|连接)$/u],
    connectionStart: /^(?:把|将|从)?.{1,80}(?:连接到|连到|接到)$/u,
    note: /^(?:新增|添加|创建|做)(?:一个|一条)?(?:叫|名为|标题为)?(?<title>.+?)(?:的)?(?:便签|备注|笔记)$/u,
    step: /^(?:新增|添加|创建)(?:一个)?(?:叫|名为|标题为)(?<title>.+?)(?:的)?(?:节点|步骤)$/u,
    after: /^在(?<at>.+?)(?:之后|后面|后)(?:新增|添加|插入)(?:一个)?(?:名为|叫)?(?<title>.+?)(?:的(?:节点|步骤))?$/u,
    before: /^在(?<at>.+?)(?:之前|前面|前)(?:新增|添加|插入)(?:一个)?(?:名为|叫)?(?<title>.+?)(?:的(?:节点|步骤))?$/u,
    insert: /^在(?<from>.+?)(?:和|与)(?<to>.+?)之间(?:新增|添加|插入)(?:一个)?(?:名为|叫)?(?<title>.+?)(?:的(?:节点|步骤))?$/u,
    rename: /^(?:把|将)(?<at>.+?)(?:的名字|的名称)?(?:改名为|重命名为|改为|改成)(?<title>.+)$/u,
  },
  'zh-Hant': {
    controls: {
      save: '儲存|保存|確認|套用|(?:儲存|保存|確認|套用)(?:這個|該|此|呢個)?(?:提案|變更|修改)',
      yes: '是|是的|係|好|好的|可以|對', cancel: '取消|取消(?:這個|該|此|呢個)?(?:提案|變更|修改|預覽)|撤銷(?:這個|該|此)?提案|拒絕(?:這個|該|此)?提案|算了',
      stop: '停止|停下|停一下|停止(?:工作|回答|對話)|唔好繼續', undo: '復原|撤銷|還原|(?:撤銷|復原|還原)(?:剛才|上次|上一項)的?(?:修改|變更|編輯|操作)',
      redo: '重做|恢復剛才的變更|重新套用', wait: '等等|等一下|等一等|稍等', no: '不是|不對|唔係|唔啱|不要這個',
    },
    points: '這個節點|那個節點|呢個節點|嗰個節點|這裡|那裡|這裏|那裏|這邊|那邊|這個|那個|呢度|嗰度|呢個|嗰個',
    instead: '^(?:我改一下|說錯了|不對|不是|唔係|唔啱|不要這個|改為)[,，、\\s]*',
    keeps: '^(?:請)?(?:不要|別|唔好)(?:取消|停止|撤銷|儲存|保存|確認|套用)(?:(?:這個|該|呢個)?(?:提案|修改))?$',
    connect: [/^(?:把|將|從|由)?(?<from>.+?)(?:連接到|連到|接到|連去)(?<to>.+)$/u, /^(?:從|由)(?<from>.+?)(?:到|往)(?<to>.+?)(?:接上|連起來|連接)$/u],
    connectionStart: /^(?:把|將|從|由)?.{1,80}(?:連接到|連到|接到|連去)$/u,
    note: /^(?:新增|加入|添加|建立|做)(?:一個|一條)?(?:叫|名為|標題為)?(?<title>.+?)(?:的)?(?:便箋|備註|筆記)$/u,
    step: /^(?:新增|加入|添加|建立)(?:一個)?(?:叫|名為|標題為)(?<title>.+?)(?:的)?(?:節點|步驟)$/u,
    after: /^在(?<at>.+?)(?:之後|後面|後)(?:新增|加入|添加|插入)(?:一個)?(?:名為|叫)?(?<title>.+?)(?:的(?:節點|步驟))?$/u,
    before: /^在(?<at>.+?)(?:之前|前面|前)(?:新增|加入|添加|插入)(?:一個)?(?:名為|叫)?(?<title>.+?)(?:的(?:節點|步驟))?$/u,
    insert: /^在(?<from>.+?)(?:和|與)(?<to>.+?)之間(?:新增|加入|添加|插入)(?:一個)?(?:名為|叫)?(?<title>.+?)(?:的(?:節點|步驟))?$/u,
    rename: /^(?:把|將)(?<at>.+?)(?:的名字|的名稱)?(?:改名為|重新命名為|改為|改成)(?<title>.+)$/u,
  },
  es: {
    controls: {
      save: 'guarda|guardar|confirma|confirmar|aplica|aplicar|(?:guarda|guardar|confirma|confirmar|aplica|aplicar) (?:la propuesta|esta propuesta|el cambio|los cambios)|guárdalo|confírmalo|apl[ií]calo',
      yes: 'sí|de acuerdo|vale|correcto|está bien', cancel: 'cancela|cancelar|cancélalo|(?:cancela|cancelar|descarta|descartar|rechaza) (?:la propuesta|esta propuesta|el cambio|la vista previa)|olvídalo|déjalo',
      stop: 'para|detente|alto|párate|deja de responder|detén (?:el trabajo|la respuesta|la conversación)', undo: 'deshaz|deshacer|deshazlo|(?:deshaz|deshacer) (?:la última edición|el (?:último )?cambio)',
      redo: 'rehaz|rehacer|rehazlo|vuelve a aplicar (?:el cambio|la última edición)', wait: 'espera|un momento|espera un momento', no: 'no|eso no|no es eso|así no',
    },
    points: 'este nodo|ese nodo|aquí|ahí|allí|este|ese|esto|eso',
    instead: '^(?:corrijo[, ]+|no[, ]+|en vez de (?:eso|esto)[, ]+|en su lugar[, ]+)',
    keeps: '^no (?:canceles|pares|deshagas|guardes|confirmes|apliques)(?: (?:la propuesta|los cambios))?$',
    connect: [/^(?:conecta|une|enlaza) (?:de |desde )?(?<from>.+?) (?:con|a|hasta) (?<to>.+)$/iu, /^de (?<from>.+?) a (?<to>.+?) (?:conecta|une|enlaza)$/iu],
    connectionStart: /^(?:conecta|une|enlaza) (?:de |desde )?.{1,80} (?:con|a|hasta)$/iu,
    note: /^(?:añade|agrega|crea|escribe) (?:una )?nota(?: (?:llamada|titulada))? (?<title>.+)$/iu,
    step: /^(?:añade|agrega|crea) (?:un )?(?:nodo|paso) (?:llamado|titulado) (?<title>.+)$/iu,
    after: /^(?:añade|agrega|crea|inserta) (?:(?:un )?(?:nodo|paso) (?:llamado )?)?(?<title>.+?) después de (?<at>.+)$/iu,
    before: /^(?:añade|agrega|crea|inserta) (?:(?:un )?(?:nodo|paso) (?:llamado )?)?(?<title>.+?) antes de (?<at>.+)$/iu,
    insert: /^(?:añade|agrega|inserta) (?:(?:un )?(?:nodo|paso) (?:llamado )?)?(?<title>.+?) entre (?<from>.+?) y (?<to>.+)$/iu,
    rename: /^(?:renombra|cambia el nombre de) (?<at>.+?) (?:a|por) (?<title>.+)$/iu,
  },
  fr: {
    controls: {
      save: 'enregistre|enregistrer|valide|valider|confirme|confirmer|applique|appliquer|(?:enregistre|enregistrer|valide|valider|confirme|confirmer|applique|appliquer) (?:la proposition|cette proposition|la modification|les modifications)',
      yes: 'oui|d[’\']accord|ok|c[’\']est bon', cancel: 'annule|annuler|annule ça|(?:annule|annuler|rejette|rejeter) (?:la proposition|cette proposition|la modification|l[’\']aperçu)|laisse tomber',
      stop: 'stop|arrête|arrête-toi|arrête (?:le travail|de répondre|la conversation)', undo: '(?:annule|annuler) (?:la dernière modification|la dernière action|le dernier changement)|reviens en arrière|annule la dernière édition',
      redo: 'rétablis|rétablir|(?:rétablis|refais) (?:la dernière modification|la dernière action)', wait: 'attends|un instant|une seconde', no: 'non|pas ça|ce n[’\']est pas ça',
    },
    points: 'ce nœud|ce noeud|celui-ci|celui-là|ici|là-bas|là|ceci|cela|ça',
    instead: '^(?:je corrige[, ]+|non[, ]+|à la place[, ]+|plutôt que (?:ça|cela)[, ]+)',
    keeps: '^n[’\']?(?:e )?(?:annule|arrête|enregistre|valide|confirme|applique) pas(?: (?:la proposition|les modifications))?$',
    connect: [/^(?:relie|connecte) (?:de )?(?<from>.+?) (?:à|vers) (?<to>.+)$/iu, /^d(?:e |[’'])(?<from>.+?) à (?<to>.+?) (?:relie|connecte)$/iu],
    connectionStart: /^(?:relie|connecte) (?:de )?.{1,80} (?:à|vers)$/iu,
    note: /^(?:ajoute|crée|écris) (?:une )?note(?: (?:intitulée|nommée))? (?<title>.+)$/iu,
    step: /^(?:ajoute|crée) (?:un |une )?(?:nœud|noeud|étape) (?:appelée?|intitulée?) (?<title>.+)$/iu,
    after: /^(?:ajoute|crée|insère) (?:(?:un )?(?:nœud|noeud|étape) (?:appelé[e]? )?)?(?<title>.+?) après (?<at>.+)$/iu,
    before: /^(?:ajoute|crée|insère) (?:(?:un )?(?:nœud|noeud|étape) (?:appelé[e]? )?)?(?<title>.+?) avant (?<at>.+)$/iu,
    insert: /^(?:ajoute|insère) (?:(?:un )?(?:nœud|noeud|étape) (?:appelé[e]? )?)?(?<title>.+?) entre (?<from>.+?) et (?<to>.+)$/iu,
    rename: /^(?:renomme|change le nom de) (?<at>.+?) (?:en|par) (?<title>.+)$/iu,
  },
};

const quote = /"([^"\n]+)"|“([^”\n]+)”|‘([^’\n]+)’|(?<![\p{L}\p{N}])'([^'\n]+)'(?![\p{L}\p{N}])|「([^」\n]+)」|『([^』\n]+)』|«([^»\n]+)»/gu;
const protect = (raw: string) => {
  const names: string[] = [];
  const text = raw.replace(quote, (_, ...groups) => {
    names.push(groups.slice(0, 7).find(value => value !== undefined)!);
    return '\uE000' + (names.length - 1) + '\uE001';
  });
  const standalone = (value: string) => /^\uE000(\d+)\uE001$/.exec(value.trim());
  const read = (value: string) => {
    const quoted = standalone(value);
    if (quoted) return names[Number(quoted[1])];
    return /[\uE000\uE001"“”‘「」『』«»]/u.test(value) ? undefined : value.trim();
  };
  return { text, read, standalone };
};
const cjk = (locale: CommandLocale) => locale === 'ja' || locale.startsWith('zh-');
const finish = /[.!。！…]+\s*$/u;

export function commandWords(raw: string, locale: CommandLocale): string[] {
  const pattern = grammar[locale].points, text = protect(raw).text.split(/["“‘「『«]/u, 1)[0];
  const words = cjk(locale) ? pattern : '(?<![\\p{L}\\p{N}])(?:' + pattern + ')(?![\\p{L}\\p{N}])';
  return Array.from(text.matchAll(new RegExp(words, 'giu')), hit => hit[0]);
}

export function commandControl(raw: string, locale: CommandLocale): Control | undefined {
  if (/[?？¿]/u.test(raw)) return;
  let text = raw.normalize('NFC').replace(finish, '').trim().replace(/\s+/g, ' ');
  if (cjk(locale)) text = text.replace(/\s+/g, '');
  const polite: Record<CommandLocale, RegExp> = {
    en: /^please[, ]+|,? please$/gi, ja: /(?:ください|下さい)$/gu,
    'zh-Hans': /^请\s*/u, 'zh-Hant': /^請\s*/u, es: /^por favor[, ]+|,? por favor$/gi,
    fr: /^s[’']il (?:vous|te) plaît[, ]+|,? s[’']il (?:vous|te) plaît$/gi,
  };
  text = text.replace(polite[locale], '').trim();
  const assent: Record<CommandLocale, RegExp> = {
    en: /^(?:yes|okay|ok)[, ]+/iu, ja: /^(?:はい|うん)[、,]/u,
    'zh-Hans': /^(?:好的|好)[，,]/u, 'zh-Hant': /^(?:好的|好)[，,]/u,
    es: /^(?:sí|vale)[, ]+/iu, fr: /^(?:oui|d[’']accord)[, ]+/iu,
  };
  const explicit = text.replace(assent[locale], '');
  if (new RegExp('^(?:' + grammar[locale].controls.save + ')$', 'iu').test(explicit)) return 'save';
  return (Object.entries(grammar[locale].controls) as [Control, string][]).find(([, expression]) => new RegExp('^(?:' + expression + ')$', 'iu').test(text))?.[0];
}

export function startsConnection(raw: string, locale: CommandLocale): boolean {
  const text = protect(raw).text.trim().replace(/\s+/g, ' ');
  return grammar[locale].connectionStart.test(text);
}

/** The imperative and all its arguments must fit one grammar. Quoted names are opaque. */
export function readCommand(raw: string, locale: CommandLocale): Intent | undefined {
  const g = grammar[locale], masked = protect(raw);
  if (/[?？¿]/u.test(masked.text)) return;
  const control = commandControl(masked.text, locale);
  switch (control) {
    case 'save': return { kind: 'affirm', explicit: true };
    case 'yes': return { kind: 'affirm' };
    case 'no': return { kind: 'wait', no: true };
    case 'wait': case 'cancel': case 'stop': case 'undo': case 'redo': return { kind: control };
  }
  let text = masked.text.replace(finish, '').trim();
  if (new RegExp(g.keeps, 'iu').test(text)) return { kind: 'talk', why: 'negated', keeps: true, say: '취소하거나 멈추지 않았습니다. 그대로 두었습니다.' };
  const leader = new RegExp(g.instead, 'iu').exec(text)?.[0] ?? '';
  text = text.slice(leader.length).trim();
  if (!text || /[。！？!?;；\n]|(?:^|\D)\.(?=\s+\S)/u.test(text)) return;
  if (locale === 'en') text = text.replace(/^please\s+|,?\s+please$/giu, '');
  if (locale === 'ja') text = text.replace(/して(?:ください|下さい)$/u, 'して').replace(/(?:つないで|繋いで|つなげて)(?:ください|下さい)$/u, v => v.replace(/(?:ください|下さい)$/u, ''));
  if (locale === 'zh-Hans' || locale === 'zh-Hant') text = text.replace(/^[请請]\s*/u, '');
  // Full reference fields use the same lexicon as the timing pass. Quoted references always mean names.
  let nth = 0;
  const ref = (field: string): Ref | undefined => {
    const part = field.trim(), name = masked.read(part);
    if (!name) return;
    if (!masked.standalone(part) && new RegExp('^(?:' + g.points + ')$', 'iu').test(part)) return { type: 'point', word: part, nth: nth++ };
    return { type: 'name', text: name };
  };
  const instead = leader ? { instead: true as const } : {};
  for (const pattern of g.connect) {
    const groups = pattern.exec(text)?.groups;
    if (!groups) continue;
    const from = ref(groups.from), to = ref(groups.to);
    if (from && to) return { kind: 'connect', from, to, ...instead };
    return;
  }
  for (const kind of ['insert', 'after', 'before', 'rename', 'note', 'step'] as const) {
    const groups = g[kind].exec(text)?.groups;
    if (!groups) continue;
    const title = masked.read(groups.title);
    if (!title || title.length > 80) return;
    if (kind === 'note' || kind === 'step') return { kind, title, ...instead };
    if (kind === 'insert') {
      const from = ref(groups.from), to = ref(groups.to);
      return from && to ? { kind, title, between: { from, to }, ...instead } : undefined;
    }
    const target = ref(groups.at);
    return target && { kind, title, target, ...instead };
  }
  const target = ref(text);
  if (target?.type === 'point') return leader ? { kind: 'correct', to: target } : { kind: 'pick', target };
}

const saveNegation: Record<AppLocale, RegExp> = {
  ko: /^(?:아니(?:요)?[ ,]+)?(?:(?:이|그|지금)\s*)?(?:제안(?:을|은)?\s*)?(?:저장|확정|적용)(?:은|을)?\s*(?:하지\s*마(?:세요)?|하지\s*말아(?:\s*(?:줘|주세요))?|하지\s*말자)$/u,
  en: /^(?:please[, ]+)?(?:do not|don[’']t) (?:save|confirm|apply)(?: (?:it|this|that|(?:this|that|the) (?:proposal|change|edit)))?(?: yet|,? please)?$/iu,
  ja: /^(?:まだ)?(?:(?:これ|この提案|提案|変更)を)?(?:保存|確定|適用)(?:は)?しないで(?:ください|下さい)?$/u,
  'zh-Hans': /^(?:请)?(?:先)?(?:不要|别)(?:保存|确认|应用)(?:(?:这[个项份]|该|此)?(?:提案|修改|更改))?$/u,
  'zh-Hant': /^(?:請)?(?:先)?(?:不要|別|唔好)(?:儲存|保存|確認|套用)(?:(?:這[個項份]|該|此|呢個)?(?:提案|修改|變更))?$/u,
  es: /^(?:por favor[, ]+)?no (?:(?:lo|la|los|las) )?(?:guardes|confirmes|apliques)(?: (?:la propuesta|esta propuesta|el cambio|los cambios))?(?:,? por favor)?$/iu,
  fr: /^(?:s[’']il (?:te|vous) plaît[, ]+)?n(?:e (?:(?:la|le|les) |l[’'])?|[’'])(?:enregistrez?|validez?|confirmez?|appliquez?|sauvegardez?) pas(?: (?:ça|la proposition|cette proposition|les modifications))?(?:,? s[’']il (?:te|vous) plaît)?$/iu,
};

/** Only an entire instruction can withdraw approval. Names, quotes and questions remain text. */
export function withdrawsSave(raw: string, locale: AppLocale): boolean {
  const text = raw.normalize('NFC').trim().replace(finish, '').replace(/\s+/g, ' ');
  if (/[?？¿]/u.test(text)) return false;
  return saveNegation[locale].test(locale === 'ja' || locale.startsWith('zh-') ? text.replaceAll(' ', '') : text);
}

const proposalRename: Record<AppLocale, RegExp> = {
  ko: /^(?:이|그|현재)\s*(?:제안|미리보기|카드)(?:의)?\s*(?:이름|제목)(?:을|를|은|는)?\s*(?<title>.+?)(?:으로|로)\s*(?:바꿔|변경해|수정해)(?:\s*(?:줘|주세요))?$/u,
  en: /^(?:please )?rename (?:this|that|the current|the) (?:proposal|preview) to (?<title>.+)$/iu,
  ja: /^(?:この|その)(?:提案|プレビュー)の名前を(?<title>.+?)に(?:変えて|変更して)(?:ください)?$/u,
  'zh-Hans': /^(?:请)?(?:把|将)(?:这[个项份]|该|当前)(?:提案|预览)(?:的名称)?(?:改名为|重命名为|改为|改成)(?<title>.+)$/u,
  'zh-Hant': /^(?:請)?(?:把|將)(?:這[個項份]|該|目前|呢個)(?:提案|預覽)(?:的名稱)?(?:改名為|重新命名為|改為|改成)(?<title>.+)$/u,
  es: /^(?:renombra|cambia el nombre de) (?:esta|esa|la) propuesta (?:a|por) (?<title>.+)$/iu,
  fr: /^(?:renomme|change le nom de) (?:cette|la) proposition (?:en|par) (?<title>.+)$/iu,
};

export function proposedTitle(raw: string, locale: AppLocale): string | undefined {
  const masked = protect(raw);
  const text = masked.text.replace(finish, '').trim();
  if (/[?？¿;；。!！\n]|(?<!\d)\.(?=\s+\S)/u.test(text)) return;
  const field = proposalRename[locale].exec(text)?.groups?.title;
  const title = field && masked.read(field);
  return title && title.trim() && title.length <= 80 ? title : undefined;
}

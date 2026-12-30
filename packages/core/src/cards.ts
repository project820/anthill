import { plainBreaks } from './answer.ts';
import { tr } from './messages.ts';
import { appLocales, isAppLocale, type AppLocale } from './locale.ts';
import type { JsonSchema } from './types.ts';
import { WORK_KINDS, checkedWork, workRules, type WorkKind, type WorkSpec } from './works.ts';

/** What a step makes instead of text. cards: pictures with words set over them by code, so no letter is ever drawn wrong. images: pictures alone, in any manner. video: short clips. */
export const MAKE_KINDS = ['images', 'cards', 'video'] as const;
export type MakeKind = typeof MAKE_KINDS[number];
export const CARD_RATIOS = ['2:3', '4:5', '1:1', '9:16', '16:9'] as const;
export type CardRatio = typeof CARD_RATIOS[number];
/** none: no picture, only color and type. */
export const IMAGE_ENGINES = ['codex', 'grok', 'none'] as const;
export type ImageEngine = typeof IMAGE_ENGINES[number];
export interface DrawSpec {
  kind: MakeKind; ratio: CardRatio; engine: ImageEngine;
  /** Photograph, oil painting, illustration: the user's own words. The model picks one when it is left out. */
  style?: string;
}
/** Pictures are drawn by an engine. Every other kind is written by the model and shown by code. */
export type MakeSpec = DrawSpec | WorkSpec;
export const isWorkSpec = (spec?: MakeSpec | null): spec is WorkSpec => !!spec && WORK_KINDS.some((kind) => kind === spec.kind);
export const isDrawn = (spec?: MakeSpec | null): spec is DrawSpec => !!spec && !isWorkSpec(spec);
export type AnyKind = MakeKind | WorkKind;
export interface Card {
  /** Present when combining cards written in different languages. */
  locale?: AppLocale;
  kicker: string; title: string; body: string; source: string;
  /** What the picture shows. Never the words on the card. */
  scene: string;
  /** The picture's or the clip's file in this run. Missing when it could not be made. */
  image?: string;
}
export interface CardDeck { locale?: AppLocale; kind: MakeKind; ratio: CardRatio; accent: string; style: string; items: Card[] }
export const MOST_CARDS = 12, MOST_CLIPS = 4;

const words: JsonSchema = { type: 'string' };
const form = (properties: Record<string, JsonSchema>): JsonSchema => ({ type: 'object', required: Object.keys(properties), properties });
export const cardsSchema: JsonSchema = form({
  blocked: words, locale: { type: 'string', enum: [...appLocales] }, accent: words, style: words,
  cards: { type: 'array', items: form({ kicker: words, title: words, body: words, source: words, scene: words }) },
});

const styleRule = (style?: string) => style?.trim()
  ? '- style: 사용자가 정한 그림체는 "' + style.trim().slice(0, 200) + '"입니다. 이것을 영어 한 문장으로 옮기고 다른 그림체를 섞지 않습니다.'
  : '- style: 부탁과 앞 단계에 어울리는 그림체(사진, 일러스트, 유화, 수채화, 3D 등) 하나를 정해 영어 한 문장으로 씁니다. 부탁에 그림체가 있으면 그대로 따릅니다.';
const sceneRule = '첨부한 사진에 없는 실존 인물의 얼굴과 상표는 그리지 않습니다. 실제 사건을 찍은 것처럼 꾸며 내지 않습니다.';
const cardsRules = ({ ratio, style }: DrawSpec) => [
  '결과는 ' + ratio + ' 비율의 카드 이미지 묶음입니다. 카드마다 들어갈 글과 그림 장면을 정하면, 그림은 이미지 엔진이 그리고 글자는 화면이 정확하게 얹습니다. 이미지 생성 지시문이나 설계서를 쓰는 단계가 아닙니다.',
  '- cards: 앞 단계의 원고를 그대로 살려 순서대로 담습니다. 부탁에 장수가 있으면 그 수를 따르고, 최대 ' + MOST_CARDS + '장입니다. 여러 소식을 다루면 첫 장은 표지입니다.',
  '- kicker: 카드 위의 짧은 분류 말. 12자 안쪽. 없으면 "".',
  '- title: 한눈에 읽히는 제목. 띄어쓰기를 포함해 28자 안쪽입니다. 낚시성 표현은 쓰지 않습니다.',
  '- body: 제목이 말하지 않은 핵심만 두 문장, 90자 안쪽. 출력 언어에 자연스러운 정중한 문체로 씁니다. 표지는 ""로 둘 수 있습니다.',
  '- source: 매체와 날짜처럼 짧게. 예: "연합뉴스 12.22". 확인한 출처가 없으면 "".',
  '- scene: 그 카드에 어울리는 배경 그림을 영어 두세 문장으로 구체적으로 씁니다. 소재, 구도, 빛을 적습니다. 실존 인물의 얼굴, 상표, 글자는 그리지 않습니다. 사건을 사진처럼 꾸며 내지 말고 상징적인 사물이나 장소로 나타냅니다. 카드마다 소재가 달라야 합니다.',
  styleRule(style),
  '- accent: 강조색 하나. "#ff8a3d" 같은 형식이며 어두운 배경에서 잘 보이는 밝은 색입니다.',
  '- 앞 단계에서 확인되지 않은 사실과 숫자는 넣지 않습니다. 카드에 담을 내용이 앞 단계에 없으면 cards를 []로 두고 blocked에 이유를 한 문장으로 씁니다. 내용이 있으면 blocked는 ""입니다.',
].join('\n');

const imagesRules = ({ ratio, style }: DrawSpec) => [
  '결과는 ' + ratio + ' 비율의 이미지 파일입니다. 여기서 정한 장면을 이미지 엔진이 바로 그립니다. 지시문을 설명하거나 설계서를 쓰는 단계가 아닙니다.',
  '- cards: 이미지마다 하나씩입니다. 부탁에 장수가 있으면 그 수를 따르고, 없으면 한 장입니다. 최대 ' + MOST_CARDS + '장입니다.',
  '- title: 그 이미지를 알아볼 지정된 출력 언어의 짧은 이름. 이미지에는 적히지 않습니다. kicker, body, source는 ""입니다.',
  '- scene: 이미지 하나를 영어 두세 문장으로 구체적으로 씁니다. 소재, 구도, 빛, 분위기를 적습니다. 부탁이 사진이면 렌즈와 거리를, 그림이면 재료의 느낌을 적습니다. ' + sceneRule,
  '- 앞 단계의 글이 이미 자세한 그림 지시문이면 줄이지 마세요. 그 안의 소재, 구도, 렌즈, 빛, 색, 글자, 금지 사항을 빠짐없이 scene에 옮깁니다. 이때는 문장 수를 제한하지 않습니다.',
  styleRule(style),
  '- accent는 ""입니다.',
  '- 무엇을 그릴지 앞 단계와 부탁 어디에도 없으면 cards를 []로 두고 blocked에 이유를 한 문장으로 씁니다. 있으면 blocked는 ""입니다.',
].join('\n');
const videoRules = ({ ratio, style }: DrawSpec) => [
  '결과는 ' + ratio + ' 비율의 짧은 영상입니다. 장면마다 6초 안팎의 클립 하나가 만들어집니다. 콘티를 설명하는 단계가 아닙니다.',
  '- cards: 클립마다 하나씩, 이어지는 순서로 담습니다. 부탁에 수가 없으면 하나, 최대 ' + MOST_CLIPS + '개입니다.',
  '- title: 그 장면을 알아볼 지정된 출력 언어의 짧은 이름. kicker, body, source는 ""입니다.',
  '- scene: 영어 두세 문장. 첫 화면의 소재와 구도, 그리고 무엇이 화면 어디에서 어디로 움직이는지와 카메라 움직임 하나를 적습니다. 한 클립에 움직임은 하나만 둡니다. ' + sceneRule,
  styleRule(style),
  '- accent는 ""입니다. 만들 내용이 없으면 cards를 []로 두고 blocked에 이유를 씁니다. 있으면 blocked는 ""입니다.',
].join('\n');
export const makeRules = (spec: MakeSpec) => isWorkSpec(spec) ? workRules(spec) : (spec.kind === 'cards' ? cardsRules : spec.kind === 'video' ? videoRules : imagesRules)(spec);

const line = (value: unknown, most: number) => typeof value === 'string' ? plainBreaks(value).replace(/\s+/g, ' ').trim().slice(0, most) : '';
/** What a scene says goes to an engine that can open files, so nothing in it may look like the place of one. */
const noPaths = (text: string) => text.replace(/(?<![\w\d])(?:[a-z]+:\/\/|~\/|\.{0,2}\/(?=[\w.-]+\/))\S+/gi, '').replace(/\s+/g, ' ').trim();
const accentOf = (value: unknown) => { const accent = line(value, 7); return /^#[0-9a-f]{6}$/i.test(accent) ? accent : '#ffb052'; };
/** What came back as cards that can be drawn. */
export function deckOf(output: unknown, { kind, ratio }: Pick<DrawSpec, 'kind' | 'ratio'>): CardDeck | undefined {
  const raw = (output && typeof output === 'object' ? output : {}) as { locale?: unknown; cards?: unknown; accent?: unknown; style?: unknown };
  const items = (Array.isArray(raw.cards) ? raw.cards : []).map((item) => {
    const card = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    return { kicker: line(card.kicker, 24), title: line(card.title, 80), body: line(card.body, 240), source: line(card.source, 80), scene: noPaths(line(card.scene, 4000)) };
  }).filter((card) => card.title && (kind === 'cards' || card.scene)).slice(0, kind === 'video' ? MOST_CLIPS : MOST_CARDS);
  if (!items.length) return;
  return { kind, ratio, ...(isAppLocale(raw.locale) && { locale: raw.locale }), accent: accentOf(raw.accent), style: noPaths(line(raw.style, 300)), items };
}
/** The same cards for the steps after this one, and for anyone who reads instead of looks. */
export const deckText = (deck: CardDeck, note = '', locale: AppLocale = 'ko') => [tr(deck.locale ?? locale, { cards: '카드 {0}장을 만들었습니다.', images: '이미지 {0}장을 만들었습니다.', video: '영상 {0}개를 만들었습니다.' }[deck.kind], deck.items.length) + (note ? ' ' + note : ''),
  ...deck.items.map((card, i) => ['## ' + (i + 1) + '. ' + card.title, card.body, card.source && tr(card.locale ?? deck.locale ?? locale, '출처: {0}', card.source)].filter(Boolean).join('\n\n'))].join('\n\n').trim();
/** One picture from a request that is already complete. */
export const briefDeck = (title: string, scene: string, { kind, ratio }: DrawSpec): CardDeck => ({ kind, ratio, accent: '#ffb052', style: '', items: [{ kicker: '', title: title.slice(0, 80), body: '', source: '', scene }] });
/** The deck in a result. Anyone may hand in a result, so what is shown is held to the same form again. */
export const deckIn = (output: unknown): CardDeck | undefined => {
  const made = output && typeof output === 'object' ? (output as { made?: Partial<CardDeck> }).made : undefined;
  if (!made || typeof made !== 'object' || !Array.isArray(made.items)) return;
  const kind = MAKE_KINDS.find((value) => value === made.kind), ratio = CARD_RATIOS.find((value) => value === made.ratio);
  const items = made.items.filter((card) => !!card && typeof card === 'object').slice(0, MOST_CARDS).map((card): Card => ({
    ...(isAppLocale(card.locale) && { locale: card.locale }),
    kicker: line(card.kicker, 24), title: line(card.title, 80), body: line(card.body, 240), source: line(card.source, 80), scene: typeof card.scene === 'string' ? card.scene.slice(0, 20_000) : '',
    ...(typeof card.image === 'string' && /^[\w-]+\.(?:png|jpg|webp|mp4)$/.test(card.image) && { image: card.image }),
  }));
  return kind && ratio && items.length ? { kind, ratio, ...(isAppLocale(made.locale) && { locale: made.locale }), accent: accentOf(made.accent), style: line(made.style, 300), items } : undefined;
};
export function checkedMakes(value: unknown): MakeSpec | undefined {
  const work = checkedWork(value);
  if (work) return work;
  const { kind, ratio, engine, style } = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const spec = { kind: MAKE_KINDS.find((one) => one === kind)!, ratio: CARD_RATIOS.find((one) => one === ratio)!, engine: IMAGE_ENGINES.find((one) => one === engine)! };
  if (!spec.kind || !spec.ratio || !spec.engine || spec.engine === 'none' && spec.kind !== 'cards' || style !== undefined && typeof style !== 'string') return;
  return { ...spec, ...(typeof style === 'string' && style.trim() && { style: style.trim().slice(0, 200) }) };
}

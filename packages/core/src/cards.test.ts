import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from './ops.ts';
import { sampleContactFlow } from './sample.fixture.ts';
import { deckIn, deckOf, deckText, makeRules, MOST_CARDS, MOST_CLIPS, type DrawSpec } from './cards.ts';

const spec = (kind: DrawSpec['kind'], more: Partial<DrawSpec> = {}): DrawSpec => ({ kind, ratio: '1:1', engine: 'codex', ...more });
const card = (more = {}) => ({ kicker: '', title: '노을', body: '', source: '', scene: 'A quiet harbor.', ...more });

test('받은 장면을 그릴 수 있는 묶음으로 정리하고, 빈 것과 넘치는 것은 뺀다', () => {
  const cards = [card({ title: ' 첫\\n장 ', body: 5 }), card({ title: '' }), card({ title: '장면 없음', scene: '' }), null];
  assert.deepEqual(deckOf({ cards, accent: 'red', style: 'oil' }, spec('cards'))!.items.map((one) => [one.title, one.body, one.scene]), [['첫 장', '', 'A quiet harbor.'], ['장면 없음', '', '']]);
  const images = deckOf({ cards, accent: '#aabbcc' }, spec('images', { ratio: '16:9' }))!;
  assert.deepEqual([images.kind, images.ratio, images.accent, images.items.length], ['images', '16:9', '#aabbcc', 1]);
  const many = Array.from({ length: 20 }, () => card());
  assert.deepEqual([deckOf({ cards: many }, spec('cards'))!.items.length, deckOf({ cards: many }, spec('video'))!.items.length], [MOST_CARDS, MOST_CLIPS]);
  assert.deepEqual([deckOf({ cards: [] }, spec('cards')), deckOf('x', spec('images')), deckIn({ answer: '글' }), deckIn(null)], [undefined, undefined, undefined, undefined]);
});
test('다음 단계가 읽을 글에는 무엇을 몇 개 만들었는지와 내용이 남는다', () => {
  const deck = deckOf({ cards: [card({ body: '본문입니다.', source: '연합뉴스' })] }, spec('cards'))!;
  assert.equal(deckText(deck), '카드 1장을 만들었습니다.\n\n## 1. 노을\n\n본문입니다.\n\n출처: 연합뉴스');
  assert.match(deckText({ ...deck, kind: 'video' }), /^영상 1개를/);
  assert.deepEqual(deckIn({ answer: '', made: deck }), deck);
});
test('사용자가 정한 그림체와 비율이 지시에 들어가고, 이미지 단계에는 카드 글 규칙이 섞이지 않는다', () => {
  assert.match(makeRules(spec('images', { style: '유화', ratio: '4:5' })), /4:5 비율의 이미지[\s\S]*"유화"/);
  assert.doesNotMatch(makeRules(spec('images')), /카드 이미지|표지/);
  assert.match(makeRules(spec('video')), /클립/);
});
test('밖에서 낸 결과도 같은 검사를 거쳐서, 색이나 파일 이름에 다른 것을 끼워 넣지 못한다', () => {
  const made = deckIn({ made: { kind: 'cards', ratio: '2:3', accent: '"><img src=x onerror=alert(1)>', items: [{ title: 5, image: '../../x.png' }, { title: '둘', image: 'a-1.jpg' }] } })!;
  assert.deepEqual([made.accent, made.items.map((one) => [one.title, one.image])], ['#ffb052', [['', undefined], ['둘', 'a-1.jpg']]]);
  assert.equal(deckIn({ made: { kind: 'x', ratio: '2:3', items: [{}] } }), undefined);
  assert.equal(deckOf({ cards: [card({ scene: 'Use ~/Pictures/a.png and file:///etc/x or /Users/me/b.jpg as a harbor.' })] }, spec('images'))!.items[0].scene, 'Use and or as a harbor.');
});
test('모양이 맞지 않는 결과물 설정은 저장하지 않는다', () => {
  const set = (makes: unknown) => applyOps(sampleContactFlow(), [{ op: 'node.update', id: 'read_card', set: { makes } as never }]).nodes.find((node) => node.id === 'read_card')!.makes;
  assert.deepEqual(set({ kind: 'images', ratio: '1:1', engine: 'grok', style: ' 유화 ', more: 1 }), { kind: 'images', ratio: '1:1', engine: 'grok', style: '유화' });
  assert.equal(set(null), undefined);
  for (const bad of [{ kind: 'images' }, { kind: 'images', ratio: '1:1', engine: 'film' }, { kind: 'images', ratio: '1:1', engine: 'none' }]) assert.throws(() => set(bad), /makes/);
});

test('요청한 카드 언어를 유지하며 예전 카드와 섞여도 출처는 해당 카드 언어로 쓴다', async () => {
  const { itemsOf } = await import('./works.ts');
  const deck = deckOf({ cards: [card({ title: 'Mar', source: '原文' })], locale: 'es' }, spec('cards'))!;
  const saved = deckIn({ made: deck })!;
  assert.equal(saved.locale, 'es');
  assert.match(deckText(saved, '', 'en'), /Fuente: 原文/);
  const french = { ...saved.items[0], title: 'Mer', locale: 'fr' as const };
  const mixed = deckIn({ made: { ...saved, items: [...saved.items, french] } })!;
  assert.equal(mixed.items[1].locale, 'fr');
  assert.deepEqual(itemsOf({ made: mixed }, 'en').map(it => it.locale), ['es', 'fr']);
  assert.match(deckText(mixed, '', 'en'), /Source\s*: 原文/);
  const old = deckIn({ made: { ...saved, locale: 'bad' } })!;
  assert.equal(old.locale, undefined);
  assert.match(deckText(old, '', 'en'), /Source: 原文/);
});

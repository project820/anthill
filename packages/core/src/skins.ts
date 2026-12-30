/*
 * How the nodes of a board are drawn. A skin changes nothing else: every node keeps its place and size, so a board can
 * change its skin back and forth and stays as it was. Shapes and colors a person gave a node are kept for the classic look.
 */
export const SKIN_IDS = ['classic', 'hobbyist', 'capsule', 'modern', 'colony', 'paragraphic', 'stack', 'blueprint', 'editorial', 'rack', 'metro'] as const;
export type SkinId = typeof SKIN_IDS[number];
export type SkinPart = 'input' | 'file' | 'ai' | 'make' | 'human' | 'gate';
export interface Skin {
  id: SkinId; name: string; about: string;
  /** The board behind it, unless the board has a color of its own. */
  canvas?: { dark: string; light: string };
  grid?: 'none' | 'dots' | 'lines';
  /** How wide lines are drawn that have no width of their own. */
  line?: number;
  /** One color for each kind of node. */
  parts?: Record<'dark' | 'light', Record<SkinPart, string>>;
}
const parts = (dark: string, light: string): Skin['parts'] => {
  const read = (all: string) => { const [input, file, ai, make, human, gate] = all.split(' '); return { input, file, ai, make, human, gate }; };
  return { dark: read(dark), light: read(light) };
};
const usual = parts('#7fa8f5 #eab257 #b79bff #ff9079 #79cf96 #b9bcc9', '#3a6be0 #a86a00 #7446c9 #c2452f #2c7d46 #5c6070');
export const SKINS: Skin[] = [
  { id: 'classic', name: 'Classic', about: '도형과 색으로 나누는 처음 모양' },
  { id: 'hobbyist', name: 'Hobbyist', about: '머리띠 색으로 종류를 나눕니다', parts: usual },
  { id: 'capsule', name: 'Capsule', about: '한 줄 캡슐, 값이 많은 보드에', parts: usual },
  { id: 'modern', name: 'Modern', about: '이름은 밖에, 내용은 크게', canvas: { dark: '#141416', light: '#f3f3f5' }, parts: usual },
  { id: 'colony', name: 'Colony', about: '방과 굴로 이어지는 Anthill 모양', parts: usual },
  { id: 'paragraphic', name: 'Paragraphic', about: '그룹 안을 한 판처럼', canvas: { dark: '#1a1a1d', light: '#f0f0f3' }, parts: usual },
  { id: 'stack', name: 'Modern Stack', about: '입력은 판으로, 단계는 굴로', parts: usual },
  { id: 'blueprint', name: 'Blueprint', about: '설계 도면', canvas: { dark: '#0d2a4a', light: '#f4f7fb' }, grid: 'lines', line: 2, parts: parts('#cfe6ff #ffd98a #d9ccff #ffb9a6 #a8f0c4 #ffffff', '#2b5c94 #94640a #5d3fb0 #b23f28 #1d7042 #123a66') },
  { id: 'editorial', name: 'Editorial', about: '활자와 가는 줄', canvas: { dark: '#191714', light: '#faf7f1' }, grid: 'none', line: 1.6, parts: parts('#f2ece1 #f2ece1 #f2ece1 #ff8a70 #ff8a70 #f2ece1', '#1d1a16 #1d1a16 #1d1a16 #b3341f #b3341f #1d1a16') },
  { id: 'rack', name: 'Studio Rack', about: '손잡이와 케이블', canvas: { dark: '#1b191f', light: '#cfcac0' }, grid: 'none', line: 6, parts: parts('#ffb347 #ffd27a #7ee0c3 #ff6f5c #8fe08a #c9c3d1', '#b34708 #7c5a00 #0b6a54 #b3260f #2c6b28 #4d4657') },
  { id: 'metro', name: 'Metro', about: '역과 노선만 남긴 모양', canvas: { dark: '#14161a', light: '#fbfaf7' }, grid: 'none', line: 8, parts: parts('#4ea3f5 #f2b233 #c07be0 #ff5a4f #2fc98a #f3f3f0', '#0065bd #9a6400 #8a3ea8 #d11f17 #00794c #16181c') },
];
/** Nothing for the classic look, and for a skin a newer version made. */
export const skinOf = (canvas?: { skin?: string }): Skin | undefined => canvas?.skin && canvas.skin !== 'classic' ? SKINS.find((skin) => skin.id === canvas.skin) : undefined;

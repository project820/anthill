import { byClaudeCode, type TalkOffer } from '@aflow/core';
import { getAppLocale, ui } from './i18n.ts';
import type { SubmarineView } from './submarineSession.ts';

/** What is asked for. What really answered is only known from the answer. */
export const LUNA = { model: 'gpt-6-luna', tier: 'priority' } as const;
type By = NonNullable<SubmarineView['luna']>['by'];
const bare = (model: string) => model.split('/').at(-1);

/** The model and the tier in one line. Nothing is claimed that the answer did not say. */
export function lunaLabel(by: By, agreedModel?: string): string {
  const elapsed = (ms: number) => ui('{0}초', (ms / 1000).toLocaleString(getAppLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
  if (agreedModel !== undefined) {
    if (!by) return agreedModel;
    const tier = by.tier === 'priority' || by.tier === 'fast' ? ui('빠른 등급 확인') : by.tier;
    return [by.model, tier, elapsed(by.elapsedMs)].filter(Boolean).join(' · ');
  }
  if (!by) return ui('{0} · 빠른 등급으로 요청', LUNA.model);
  const model = bare(by.model) === LUNA.model ? LUNA.model : ui('요청 {0}, 응답 {1}', LUNA.model, by.model);
  const tier = !by.tier ? ui('빠른 등급 요청, 적용 여부 미확인') : by.tier === LUNA.tier || by.tier === 'fast' ? ui('빠른 등급 확인') : ui('빠른 등급 요청, 응답은 {0}', by.tier);
  return [model, tier, elapsed(by.elapsedMs)].join(' · ');
}

/** What the user agrees to before anything leaves this Mac. */
const LUNA_SCOPE = [
  ['보내는 것', '이 보드의 제목, 노드 이름과 종류(최대 60개), 연결과 그 이름·조건·종류·설명(최대 100개), 메모·생각·그룹 본문의 앞부분, 보드 전체의 노드와 연결 수, 가리킨 노드'],
  ['대화', '켠 뒤에 한 말과 답, 번호 목록, 제안·저장·취소·되돌리기 기록(최근 12개), 지금 미리보기'],
  ['보내지 않는 것', '목소리, 말하는 중인 글자, 실행 단계의 본문, 다른 보드, 파일'],
  ['처리하는 곳', '이 Mac 밖의 OpenAI 모델 {0} (OpenCodex 경유, 빠른 등급으로 요청)'],
  ['적용 범위', '이 보드에서만. 끄거나 서브마린을 닫으면 풀리고, 다시 켤 때 또 묻습니다.'],
] as const;
export const lunaScope = (): [string, string][] => LUNA_SCOPE.map(([label, copy]) => [ui(label), ui(copy, LUNA.model)]);

/** The approved scope 3 copy. Use the server's model name in the same control that gives consent. */
export const dialogueTitle = (model: string) => ui('이 보드에서 {0}과 대화할까요?', model);
export const DIALOGUE_SCOPE = {
  intro: '동의한 뒤 이 보드에서 나눈 대화의 일부를 외부 모델로 보냅니다.',
  items: [
    '확정된 말 원문과 최근 답변',
    '대화 메모와 그 근거',
    '이 보드 전체의 노드 제목과 연결 정보(노드 60개, 연결 100개까지)',
    '후보 목록과 편집 카드 요약',
    '저장하거나 되돌린 작업 정보',
  ],
  boundary: [
    '직접 가리킨 메모·생각·그룹의 내용을 상의할 수 있습니다. 이때 본문 앞 160자까지 보낼 수 있습니다.',
    '이 기기에서 읽어 달라고 한 메모 본문은 동의를 끌 때까지 제외합니다.',
    '음성과 화면 영상은 보내지 않습니다. 확정 전 글자와 다른 보드의 내용도 보내지 않습니다.',
  ],
  leave: [
    '끄면 전송을 중단하고 이 기기의 대화 기억을 비웁니다.',
    '이미 보낸 내용은 회수할 수 없습니다.',
    '보드 변경은 직접 확정해야 저장됩니다.',
  ],
  close: '지금은 끄기',
  open: '이 보드에서 켜기',
} as const;

/** What is agreed to before a talk that goes on. Who gets it stands first. */
export const talkScope = ({ model, name, vendor }: TalkOffer): [string, string][] => [
  [ui('받는 곳'), byClaudeCode(model) ?
    ui('Anthropic의 {0}. 이 Mac의 Claude Code를 거쳐, 거기에 로그인한 계정으로 갑니다.', name) :
    ui('{0} ({1}). 이 Mac의 OpenCodex를 거쳐 갑니다.', name, vendor)],
  [ui('보내는 것'), ui('보드 전체의 노드 제목과 연결, 펼친 노드의 본문과 메모와 적은 내용, 입력과 출력의 이름과 설명, 선의 이름과 설명과 종류, 배치, 오른쪽 AI와 나눈 최근 대화, 켠 뒤의 대화와 가리킨 대상')],
  [ui('보내지 않는 것'), ui('접어서 가린 노드, 소리 자체')],
  [ui('오른쪽 AI'), ui('오른쪽 AI에 물으면 여기서 나눈 최근 대화도 그 AI의 모델에 함께 갑니다.')],
  [ui('적용 범위'), ui('앞으로 서브마린을 켜는 보드에 적용합니다. 켜지 않은 보드의 내용은 보내지 않습니다. 받는 모델이나 보내는 것이 바뀌면 다시 묻습니다.')],
  [ui('거두기'), ui('끄면 바로 멈춥니다. ‘{0}’로 언제든 거둘 수 있지만, 이미 보낸 내용은 되찾을 수 없습니다.', ui('동의 거두기'))],
  [ui('저장'), ui('보드는 확정을 누르거나 저장하자고 말할 때만 바뀝니다.')],
];

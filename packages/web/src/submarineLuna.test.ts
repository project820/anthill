import assert from 'node:assert/strict';
import test from 'node:test';
import * as copy from './submarineLuna.ts';

const { lunaScope, lunaLabel } = copy;

test('a tier that was asked for is never shown as one that was used', () => {
  assert.match(lunaLabel(undefined), /gpt-6-luna.*빠른 등급으로 요청/);
  assert.equal(lunaLabel({ model: 'gpt-6-luna', elapsedMs: 2440 }), 'gpt-6-luna · 빠른 등급 요청, 적용 여부 미확인 · 2.4초');
  assert.match(lunaLabel({ model: 'openai/gpt-6-luna', tier: 'priority', elapsedMs: 900 }), /^gpt-6-luna · 빠른 등급 확인 · 0\.9초$/);
  assert.match(lunaLabel({ model: 'gpt-6-luna', tier: 'default', elapsedMs: 900 }), /빠른 등급 요청, 응답은 default/);
  assert.match(lunaLabel({ model: 'gpt-6-terra', elapsedMs: 900 }), /요청 gpt-6-luna, 응답 gpt-6-terra/);
});

test('the user reads what is sent, what is not, to whom and for how long', () => {
  const said = lunaScope().map((line) => line.join(' ')).join('\n');
  for (const word of ['보내는 것', '제목', '이름·조건·종류·설명', '제안·저장·취소·되돌리기 기록', '메모·생각·그룹 본문', '최근 12개', '지금 미리보기', '목소리', '이 Mac 밖', 'OpenAI', 'gpt-6-luna', '이 보드에서만']) assert.ok(said.includes(word), word);
});

test('scope 3 lists the accepted content groups and names the exact advertised model', () => {
  assert.equal(copy.dialogueTitle('synthetic-model'), '이 보드에서 synthetic-model과 대화할까요?');
  assert.deepEqual(copy.DIALOGUE_SCOPE.items, [
    '확정된 말 원문과 최근 답변',
    '대화 메모와 그 근거',
    '이 보드 전체의 노드 제목과 연결 정보(노드 60개, 연결 100개까지)',
    '후보 목록과 편집 카드 요약',
    '저장하거나 되돌린 작업 정보',
  ]);
  assert.equal(copy.DIALOGUE_SCOPE.close, '지금은 끄기');
  assert.equal(copy.DIALOGUE_SCOPE.open, '이 보드에서 켜기');
  assert.equal(lunaLabel(undefined, 'synthetic-model'), 'synthetic-model');
  assert.equal(lunaLabel({ model: 'synthetic-model', elapsedMs: 90 }, 'synthetic-model'), 'synthetic-model · 0.1초');
});

test('대화를 켜기 전에 본문까지 보낸다고 알리고, 접어서 가린 노드와 소리는 보내지 않는다고 적는다', () => {
  const said = new Map(copy.talkScope({ model: 'm', name: 'Claude', vendor: 'Anthropic' }));
  assert.equal(said.get('보내는 것'), '보드 전체의 노드 제목과 연결, 펼친 노드의 본문과 메모와 적은 내용, 입력과 출력의 이름과 설명, 선의 이름과 설명과 종류, 배치, 오른쪽 AI와 나눈 최근 대화, 켠 뒤의 대화와 가리킨 대상');
  assert.equal(said.get('보내지 않는 것'), '접어서 가린 노드, 소리 자체');
  assert.equal(said.get('오른쪽 AI'), '오른쪽 AI에 물으면 여기서 나눈 최근 대화도 그 AI의 모델에 함께 갑니다.');
});

test('받는 곳에는 모델마다 실제로 거치는 프로그램만 적는다', () => {
  const where = (model: string, vendor: string) => new Map(copy.talkScope({ model, name: '이름', vendor })).get('받는 곳');
  assert.equal(where('anthropic/claude-sonnet-5-6', 'Anthropic'), 'Anthropic의 이름. 이 Mac의 Claude Code를 거쳐, 거기에 로그인한 계정으로 갑니다.');
  assert.equal(where('gpt-6-luna', 'OpenAI'), '이름 (OpenAI). 이 Mac의 OpenCodex를 거쳐 갑니다.');
});

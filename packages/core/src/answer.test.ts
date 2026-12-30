import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerText, plainBreaks } from './answer.ts';

const block = (kind: string, more = {}) => ({ kind, title: '', text: '', items: [], columns: [], rows: [], nodes: [], links: [], ...more });
const body = (one: object) => answerText({ conclusion: 'ㄱ', facts: [], blocks: [one], sources: [] })!.split('\n').slice(2);

test('결론, 핵심 수치, 표, 출처를 정해진 차례의 글로 만든다', () => {
  const text = answerText({ conclusion: '**결론:** 1안이 좋습니다.', facts: [{ label: '비용', value: '41,000원' }, { label: '', value: 'x' }],
    blocks: [block('table', { title: '비교', columns: ['장소', '요금', '메모'], rows: [['가|나', '5,000원', '가까움'], ['다', '12,000원']] })], sources: [{ title: '안[내]', url: 'https://a.kr/b' }, { title: '나쁨', url: 'javascript:1' }] });
  assert.equal(text, '1안이 좋습니다.\n\n- **비용:** 41,000원\n\n## 비교\n\n| 장소 | 요금 | 메모 |\n| --- | ---: | --- |\n| 가\\|나 | 5,000원 | 가까움 |\n| 다 | 12,000원 | 기재하지 않음 |\n\n## 출처\n\n- [안내](https://a.kr/b)');
});
test('형식에 맞지 않는 표와 도식은 맞는 형식으로 바꾼다', () => {
  assert.deepEqual(body(block('table', { columns: ['것', '값'], rows: [['가', '1']] })), ['- **가:** 1']);
  assert.equal(body(block('table', { columns: ['것', '이유', '값'], rows: [['가', '첫째입니다. 둘째입니다. 셋째입니다.', '1']] }))[0], '### 가');
  const nodes = [{ id: 'a', text: '준비', decision: false }, { id: 'b', text: '출발', decision: false }, { id: 'c', text: '비가 "오나"?', decision: true }];
  assert.deepEqual(body(block('flow', { nodes: nodes.slice(0, 2), links: [{ from: 'a', to: 'b', when: '' }] })), ['1. 준비', '2. 출발']);
  const fork = [{ from: 'c', to: 'a', when: '예' }, { from: 'c', to: 'b', when: '아니요' }];
  assert.deepEqual(body(block('flow', { nodes, links: fork })), ['```mermaid', 'flowchart TD', '  A["준비"]', '  B["출발"]', '  C{"비가 #quot;오나#quot;?"}', '  C -->|"예"| A', '  C -->|"아니요"| B', '```']);
  assert.deepEqual(body(block('flow', { nodes, links: [fork[0], { ...fork[1], when: '' }] })), ['- **비가 "오나"? (예):** 준비', '- **비가 "오나"?:** 출발']);
});
test('글자로 적힌 줄바꿈을 진짜 줄바꿈으로 바꾸고, 빈 답은 답으로 치지 않는다', () => {
  assert.equal(answerText({ answer: '결론\\n\\n시간표\\n- 10:00' }), '결론\n\n시간표\n- 10:00');
  assert.equal(plainBreaks('첫 줄\n코드 a\\nb'), '첫 줄\n코드 a\\nb');
  assert.equal(answerText({ conclusion: ' ', facts: [], blocks: [], sources: [] }), undefined);
});

test('일반 답변의 코드와 인용된 명령에서 이스케이프를 그대로 보존한다', () => {
  const tick = '\x60', fence = tick.repeat(4);
  const prose = 'A\\n\\nB', code = ['printf("\\n\\n")',tick.repeat(3),'# heading','printf("\\n\\t")'].join('\n');
  const literal = [fence+'py',code,fence,tick+'printf("\\n\\n")'+tick].join('\n');
  assert.equal(answerText({answer:prose+'\n'+literal}), 'A\n\nB\n'+literal);
});

test('CRLF와 들여쓴 번호 목록 안의 코드는 출력과 전달 단계에서 보존한다', async () => {
  const { gathered } = await import('./works.ts');
  const command = 'printf "%s\\n\\n\\t"', fence = '\x60'.repeat(3);
  for (const prefix of ['', '    ']) for (const newline of ['\n', '\r\n']) {
    const text = ['10. Code',prefix+fence+'python',prefix+command,'# Sources',prefix+fence].join(newline);
    assert.equal(answerText({ answer: text }), text);
    const summary = gathered([{ item: { title: 'Script', text: '' }, output: { answer: text } }]);
    assert.ok(summary.answer.includes(text), summary.answer);
  }
});

test('한 줄 백틱과 목록 코드 뒤의 코드 블록을 구분한다', async () => {
  const { gathered } = await import('./works.ts');
  const inline = '```one `two` print("\\n\\n")```', shell = '   printf "%s\\n\\n\\t"  ';
  for (const end of ['\n', '\r\n']) {
    const code = ['```python', '# heading', 'print("\\n\\n")  ', '', '```'].join(end);
    const prefix = [inline, '1. ~~~sh', shell, '    ~~~', '2. Done', '', '# Notes'].join(end);
    const text = prefix + end + code;
    assert.equal(answerText({ answer: text }), text);
    const summary = gathered([{ item: { title: 'Mixed', text: 'Mixed' }, output: { answer: text } }]);
    assert.ok(summary.answer.includes(prefix.replace('# Notes', '## Notes') + end + code), summary.answer);
  }
});

test('첫 줄에서 시작하는 목록 코드의 이스케이프를 유지한다', () => {
  const code = '   printf "%s\\n\\n\\t"';
  for (const end of ['\n', '\r\n']) {
    const raw = ['1. ~~~sh', code, '   ~~~', '2. Done'].join(end);
    assert.equal(answerText({ answer: raw }), raw);
  }
});

test('구조화한 목록과 순서의 여러 줄 코드를 보존한다', () => {
  for (const [kind, marker, next] of [['list', '-', '- Done'], ['steps', '1.', '2. Done']]) {
    for (const end of ['\n', '\r\n']) {
      const code = ['~~~sh', '# heading', '', 'printf "%s\\n\\n\\t"  ', '~~~'].join(end);
      const output = { blocks: [block(kind, { items: [code, 'Done'] })] };
      assert.equal(answerText(output), marker + end + code + '\n' + next);
    }
  }
  assert.equal(answerText({ blocks: [block('steps', { items: ['1. Prepare\nnow', '2. Done'] })] }), '1. Prepare now\n2. Done');
});

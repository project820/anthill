import { applyOps } from './ops.ts';
import type { FlowDoc } from './types.ts';

/** 승인을 거쳐 연락처를 등록하는 보드. 시험에만 쓴다. 실제 등록 대신 echo를 실행한다. */
export function sampleContactFlow(id = 'f_sample', now = new Date().toISOString()): FlowDoc {
  return {
    flow: { id, title: '미팅 전 연락처 확인과 등록(예제)', layout: 'LR', rev: 0, created_at: now, updated_at: now },
    nodes: [
      { id: 'start', kind: 'start', title: '시작', body: '', parent: null, order: 0, x: 0, y: 0, pinned: false },
      { id: 'check_contact', kind: 'agent', title: '연락처 확인', body: '대상 인물(inputs.person)이 연락처에 있는지 확인한다. 연락처를 쓰거나 지우지 않는다.', parent: 'start', order: 0, x: 0, y: 0, pinned: false,
        agent: 'manual', output_schema: { type: 'object', required: ['found'], properties: { found: { type: 'boolean' }, note: { type: 'string' } } } },
      { id: 'has_contact', kind: 'decision', title: '연락처 있음?', body: '', parent: 'check_contact', order: 0, x: 0, y: 0, pinned: false,
        rule: 'steps.check_contact.output.found', outcomes: ['true', 'false'] },
      { id: 'read_card', kind: 'agent', title: '명함 읽기', body: '명함에서 이름·회사·전화·이메일을 읽는다.', parent: 'has_contact', order: 1, x: 0, y: 0, pinned: false,
        agent: 'manual', output_schema: { type: 'object', required: ['contact'], properties: { contact: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, company: { type: 'string' }, phone: { type: 'string' }, email: { type: 'string' } } } } } },
      { id: 'approve', kind: 'approval', title: '등록 승인', body: '등록할 연락처를 확인한다.', parent: 'read_card', order: 0, x: 0, y: 0, pinned: false,
        show: ['steps.read_card.output.contact'] },
      { id: 'register', kind: 'task', title: '연락처 등록', body: '예제에서는 echo로 대신한다.', parent: 'approve', order: 0, x: 0, y: 0, pinned: false,
        run: ['echo', 'register', '{{steps.read_card.output.contact}}'], effects: 'external' },
      { id: 'end', kind: 'end', title: '끝', body: '', parent: 'has_contact', order: 0, x: 0, y: 0, pinned: false, join: 'any' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'check_contact', label: '' },
      { id: 'e2', source: 'check_contact', target: 'has_contact', label: '' },
      { id: 'e3', source: 'has_contact', target: 'end', label: '있음', when: 'true' },
      { id: 'e4', source: 'has_contact', target: 'read_card', label: '없음', when: 'false' },
      { id: 'e5', source: 'read_card', target: 'approve', label: '' },
      { id: 'e6', source: 'approve', target: 'register', label: '승인', when: 'approved' },
      { id: 'e7', source: 'approve', target: 'end', label: '거절', when: 'rejected' },
      { id: 'e8', source: 'register', target: 'end', label: '' },
    ],
  };
}

/** 열어 둔 대화의 수동 단계로 진행하는 같은 보드. 시험에만 쓴다. */
export function demoContactFlow(id: string, now = new Date().toISOString()): FlowDoc {
  const card = { name: '이바다', company: '바다문구(가상)', phone: '000-0000-0000', email: 'bada@example.invalid' };
  const fields = Object.keys(card);
  const noTools = '내장된 가상 데이터만 사용한다. 주소록, 파일, 웹은 열지 않는다. 실행 결과는 Anthill MCP의 run_submit_step으로 제출한다.';
  return applyOps(sampleContactFlow(id, now), [
    { op: 'flow.update', set: { title: '가상 연락처 확인과 등록 체험', mode: 'agentic' } },
    { op: 'node.update', id: 'start', set: { body: 'inputs.person에 김하늘(기존) 또는 이바다(신규)를 입력한다.' } },
    { op: 'node.update', id: 'check_contact', set: {
      title: '가상 연락처 확인',
      body: `${noTools}\n가상 연락처 목록: 김하늘 (haneul@example.invalid).\ninputs.person의 앞뒤 공백을 제외한 이름이 목록에 있으면 found를 true로, 없으면 false로 제출한다.`,
    } },
    { op: 'node.update', id: 'read_card', set: {
      title: '가상 명함 읽기',
      body: `${noTools}\n가상 명함 텍스트\n이름: ${card.name}\n회사: ${card.company}\n전화: ${card.phone}\n이메일: ${card.email}\ninputs.person이 명함의 이름과 일치하면 네 값을 contact의 name, company, phone, email에 옮긴다. 일치하지 않으면 가상 명함이 없다는 오류를 제출한다.`,
      output_schema: { type: 'object', required: ['contact'], properties: { contact: {
        type: 'object', required: fields,
        properties: Object.fromEntries(Object.entries(card).map(([field, value]) => [field, { type: 'string', enum: [value] }])),
      } } },
    } },
    { op: 'node.update', id: 'approve', set: { title: '모의 등록 승인', body: '가상 명함에서 읽은 연락처를 확인한다.' } },
    { op: 'node.update', id: 'register', set: {
      title: 'echo 모의 등록', body: '별도 명령 승인 후 echo로 가상 연락처를 출력한다. 주소록에 등록하지 않는다.',
      run: ['echo', 'demo-register', ...fields.map((field) => `{{steps.read_card.output.contact.${field}}}`)],
    } },
  ]);
}

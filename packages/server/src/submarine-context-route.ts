import { dialogueText, submarineValidationText } from './submarine-language.ts';
import { CommandError, SUBMARINE_CONTEXT_SCOPE, parseSubmarineContextRequest, parseSubmarineContextResult, type BrainTurn, type FlowDoc, type SubmarineContextRequest, type SubmarineContextResult } from '@aflow/core';
import { Refusal, only, type Submarine } from './agent-gate.ts';
import type { ContractPin, SubmarineModelCalls } from './submarine-dialogue-route.ts';
import { LunaError, type LunaReason } from './submarine-luna.ts';

export type Reason = (input: { doc: FlowDoc; request: SubmarineContextRequest; signal: AbortSignal; turns?: readonly BrainTurn[] }) => Promise<SubmarineContextResult>;
type Body = Record<string, unknown>;
const MOST_MS = 30_000;
const LATE = '문맥 모델의 답이 늦어 기다리지 않습니다. 다시 말해 주세요.';
/** Said in place of what the program said, which may name folders of this Mac. */
const REASONS: Partial<Record<LunaReason, string>> = {
  timeout: LATE,
  offline: 'OpenCodex에 연결하지 못했습니다. OpenCodex가 켜져 있는지 확인해 주세요.',
  login: 'Codex 로그인이 필요합니다. Codex에 로그인한 뒤 다시 말해 주세요.',
  limit: '문맥 모델의 사용 한도에 닿았습니다. 나중에 다시 말해 주세요.',
  model: 'GPT-6 Luna를 쓸 수 없습니다. 다른 모델로 바꾸지 않았습니다.',
};
const failed = (message = '문맥 모델의 답을 받지 못했습니다. 다시 말해 주세요.') => new Refusal('model', dialogueText(message), { status: 502 });

/**
 * The way from a board to the model that follows a conversation. It only reads: an answer changes nothing, and an edit it
 * names goes back to the screen, through the same preview and button as any other. What leaves this Mac is decided by
 * the reason function. That it may leave is said by the person, with every request.
 */
export class SubmarineContext {
  private asking?: AbortController;
  constructor(private readonly submarine: Submarine, private readonly read: (flowId: string) => { doc: FlowDoc; turns?: readonly BrainTurn[] },
    private readonly reason: Reason, private readonly mostMs = MOST_MS, private readonly pin?: ContractPin, private readonly calls?: SubmarineModelCalls) {}

  /** The session ended or something newer was said. */
  stop() { this.asking?.abort(); this.asking = undefined; }

  async ask(flowId: string, body: Body, window: AbortSignal): Promise<SubmarineContextResult> {
    only(body, ['session_id', 'epoch', 'consent', 'request']);
    if (body.consent !== SUBMARINE_CONTEXT_SCOPE) throw new Refusal('consent', dialogueText('보드 내용을 문맥 모델에 보내도록 먼저 켜 주세요.'), { status: 403 });
    const check = this.submarine.reading(flowId, body), request = this.parsed(flowId, body), { doc, turns } = this.read(flowId), { rev } = doc.flow;
    const matchingRev = (current: number) => {
      if (request.rev !== current) throw new Refusal('conflict', dialogueText('보드 판본이 맞지 않습니다. 최신 내용을 확인하세요.'));
    };
    matchingRev(rev);
    this.pin?.take(body.session_id as string, SUBMARINE_CONTEXT_SCOPE);
    this.stop();
    const own = this.asking = new AbortController(), late = AbortSignal.timeout(this.mostMs), signal = AbortSignal.any([own.signal, window, late]);
    let result: unknown;
    try {
      // The answer is not waited for once it counts for nothing, whatever the model does.
      const ended = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      const input = { doc, request, signal, turns };
      const call = this.calls ? this.calls.run(signal, () => {
        this.still(check, own);
        matchingRev(this.read(flowId).doc.flow.rev);
        return this.reason(input);
      }) : (async () => this.reason(input))();
      result = await Promise.race([call, ended]);
    } catch (error) {
      this.still(check, own);
      if (late.aborted) throw failed(LATE);
      if (this.calls && error instanceof Refusal) throw error;
      throw failed(error instanceof CommandError ? submarineValidationText(error, '문맥 모델의 답을 받지 못했습니다. 다시 말해 주세요.') : error instanceof LunaError ? REASONS[error.reason] : undefined);
    } finally { if (this.asking === own) this.asking = undefined; }
    this.still(check, own);
    if (this.read(flowId).doc.flow.rev !== rev) throw new Refusal('conflict', dialogueText('답을 기다리는 사이 보드가 바뀌었습니다. 다시 말해 주세요.'));
    try { return parseSubmarineContextResult(result); } catch { throw failed(); }
  }

  private still(check: () => void, own: AbortController) {
    check();
    if (own.signal.aborted) throw new Refusal('stale_epoch', dialogueText('더 새로운 말이 있어 이 답은 쓰지 않습니다.'));
  }
  private parsed(flowId: string, body: Body) {
    try {
      const request = parseSubmarineContextRequest(body.request);
      return request.events ? { ...request, events: this.submarine.attested(flowId, body.session_id as string, request.events) } : request;
    }
    catch (error) { throw error instanceof CommandError ? new Refusal('invalid', submarineValidationText(error, '문맥 요청 형식을 확인해 주세요.'), { status: 400 }) : error; }
  }
}

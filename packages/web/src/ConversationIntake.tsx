import { ui } from './i18n.ts';
import React, { useId, useState } from 'react';
import { conversationDraftRequest } from './ConversationDraft.ts';

export type ConversationSource = 'chat' | 'external';

type Props = {
  source: ConversationSource | null;
  setSource: (source: ConversationSource | null) => void;
  hasMessages: boolean;
  hasHistory: boolean;
  selectedText: string;
  canPrefill: boolean;
  hasDraft: boolean;
  prefill: (text: string) => void;
  onCreateFromChat?: (text: string) => Promise<void>;
};

export function ConversationIntake({ source, setSource, hasMessages, hasHistory, selectedText, canPrefill, hasDraft, prefill, onCreateFromChat }: Props) {
  const panelId = useId();
  const [pasted, setPasted] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const request = conversationDraftRequest(source === 'chat' ? selectedText : pasted);

  function close() {
    setPasted('');
    setError('');
    setSource(null);
  }

  async function create() {
    if (!request || creating || !onCreateFromChat) return;
    setCreating(true);
    setError('');
    try {
      await onCreateFromChat(request);
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '새 보드를 열지 못했습니다.');
    } finally {
      setCreating(false);
    }
  }

  if (hasHistory && !onCreateFromChat) return null;

  return <section className="conversation-intake" aria-label={ui('대화에서 보드 만들기')}>
    <button type="button" className="link-button" aria-expanded={source !== null} aria-controls={panelId} disabled={creating}
      onClick={() => source ? close() : setSource(hasMessages ? 'chat' : 'external')}>{ui('대화에서 보드 만들기')}</button>
    <div id={panelId} hidden={source === null}>
      {source && <div className="conversation-fields">
        <div className="segmented" role="group" aria-label={ui('대화 출처')}>
          <button type="button" aria-pressed={source === 'chat'} disabled={!hasMessages || creating} onClick={() => setSource('chat')}>{ui('이 대화')}</button>
          <button type="button" aria-pressed={source === 'external'} disabled={creating} onClick={() => setSource('external')}>{ui('외부 대화')}</button>
        </div>
        {source === 'chat'
          ? <p className="assistant-hint">{ui('아래 대화에서 필요한 메시지를 선택하세요.')}</p>
          : <textarea data-unsent rows={4} value={pasted} disabled={creating} aria-label={ui('외부 대화 내용')}
            placeholder={ui('보드에 사용할 대화 내용을 붙여 넣으세요.')}
            onChange={(event) => setPasted(event.target.value)} />}
        <div className="conversation-actions">
          {onCreateFromChat && <button type="button" className="primary" disabled={!request || creating}
            onClick={() => void create()}>{ui(creating ? '새 보드 여는 중' : '새 보드에서 검토')}</button>}
          {!hasHistory && <button type="button" className={onCreateFromChat ? undefined : 'primary'} disabled={!request || !canPrefill || creating}
            onClick={() => { prefill(request); close(); }}>{ui(hasDraft ? '이 보드의 입력창 내용 바꾸기' : '이 보드에서 검토')}</button>}
        </div>
        {error && <p className="field-error" role="alert">{ui(error)}</p>}
      </div>}
    </div>
  </section>;
}

import {itemTitle} from './labels.ts';
import {ui} from './i18n.ts';
import type { AssistantFocus, AssistantFocusRequest, AssistantMessage, Flow } from '@aflow/core';

export function quickDestination(flow: Pick<Flow, 'id' | 'rev'>, focus?: AssistantFocusRequest, anchor?: string) {
  if (!focus) return { anchor };
  if (focus.flow_id !== flow.id || focus.rev !== flow.rev) return { error: '보드와 판본을 다시 확인해 주세요.' };
  if (focus.type === 'edge') return { error: '선에 고정되어 있습니다. 고정을 해제하고 추가할 위치를 확인하세요.' };
  if (focus.id === 'root' || focus.id === '@start') return { error: '예약된 위치와 노드 ID가 겹쳐 추가할 수 없습니다.' };
  return { anchor: focus.id };
}

export function focusCaption(focus: AssistantFocus) {
  if (focus.type === 'node') return ui('노드 · {0}', itemTitle(focus.title));
  const ends = itemTitle(focus.source.title) + ' → ' + itemTitle(focus.target.title);
  return ui('선 · {0}', [focus.label, ends].filter(Boolean).join(' · '));
}

export function composerEnter(event: { key: string; shiftKey: boolean; nativeEvent: { isComposing: boolean; keyCode: number } }, composing: boolean) {
  return event.key === 'Enter' && !event.shiftKey && !composing && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229;
}

type Draft = {
  draft: string;
  intent: AssistantMessage['intent'];
  pin?: { request: AssistantFocusRequest; focus: AssistantFocus } | null;
  reviewingHere: boolean;
};

// Keep unsent content in this tab only. Each edit creates a distinct submission token.
function createComposer(initial: Draft) {
  let current = initial;
  let sending: 'message' | 'node' | null = null;
  const listeners = new Set<() => void>();
  function change(patch: Partial<Draft>) {
    current = { ...current, ...patch };
    listeners.forEach(notify => notify());
  }
  return {
    read: () => current,
    sending: () => sending,
    setSending(value: 'message' | 'node' | null) {
      sending = value;
      listeners.forEach(notify => notify());
    },
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    change,
    complete(sent: Draft, addedRev?:number) {
      if (sent !== current) return false;
      const pin=sent.pin;
      // Only a single acknowledged add against this exact pinned version can advance it.
      const next=pin && pin.request.type==='node' && addedRev===pin.request.rev+1
        ? {...pin,request:{...pin.request,rev:addedRev}} : pin;
      change({ draft: '', reviewingHere: false, pin:next });
      return true;
    },
  };
}

const boards = new Map<string, ReturnType<typeof createComposer>>();
export function boardComposer(id: string, initial: Draft, isolated = false) {
  if (isolated) return createComposer(initial);
  let composer = boards.get(id);
  if (!composer) {
    composer = createComposer(initial);
    boards.set(id, composer);
  }
  return composer;
}

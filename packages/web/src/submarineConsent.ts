import { SUBMARINE_TALK_SCOPE } from '@aflow/core';

const KEY = 'anthill.submarine.consent';
/** What the person has agreed to in this browser. It says what may be sent and to which model, and never that anything is on. */
export interface Consent {
  given(model: string): boolean;
  give(model: string): void;
  drop(): void;
  watch(model: string, withdrawn: () => void): () => void;
}

/** Kept until it is taken back, or until what is sent or the model is another. Where nothing can be kept it holds for this page. */
export function keepConsent(
  storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  host?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
): Consent {
  const mark = (model: string) => SUBMARINE_TALK_SCOPE + ' ' + model;
  let here: string | null | undefined;
  const listeners = new Set<() => void>();
  const changed = () => { for (const listener of listeners) listener(); };
  function given(model: string) {
    let kept: string | null = null;
    try { kept = storage().getItem(KEY); } catch { /* Not in this browser. */ }
    return (here === undefined ? kept : here) === mark(model);
  }
  return {
    given,
    give(model) {
      here = undefined;
      try { storage().setItem(KEY, mark(model)); } catch { here = mark(model); }
      changed();
    },
    drop() {
      here = undefined;
      try { storage().removeItem(KEY); } catch { here = null; }
      changed();
    },
    watch(model, withdrawn) {
      const check = () => { if (!given(model)) withdrawn(); };
      const otherWindow = (event: Event) => {
        const { key, storageArea, newValue } = event as StorageEvent;
        if (key !== KEY && key !== null) return;
        try { if (storageArea && storageArea !== storage()) return; } catch { return; }
        if (newValue !== mark(model)) withdrawn();
      };
      listeners.add(check);
      host?.addEventListener('storage', otherWindow);
      return () => { listeners.delete(check); host?.removeEventListener('storage', otherWindow); };
    },
  };
}

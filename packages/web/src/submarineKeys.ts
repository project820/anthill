/**
 * While the microphone is on, Space turns it off, also when the board is free and the lock lets the key through.
 * Only a text field keeps it: listening goes on for as long as Submarine is on, and names still have to be typed.
 * The lock listens first, so this never sees a Space that stopped the work itself.
 */
const texts = 'input:not([type=checkbox],[type=radio],[type=range],[type=button],[type=submit]),textarea,[contenteditable]:not([contenteditable=false])';
const target = (event: Event) => (event.composedPath?.()[0] ?? event.target) as Element | null;
/** A picked node keeps an empty field ready for its new name. Nothing is being written there yet. */
function typing(event: Event) {
  const at = target(event);
  return !!at?.closest?.(texts) && !at.matches?.('[data-title-ready]');
}

export function silenceKey(host: Window, listening: () => boolean, stop: () => void): () => void {
  let held = false;
  const first = { capture: true };
  const swallow = (event: Event) => { event.preventDefault(); event.stopImmediatePropagation(); };
  function key(event: KeyboardEvent) {
    if (event.code !== 'Space') return;
    if (event.type === 'keyup') { if (held) swallow(event); held = false; return; }
    if (held && event.repeat) return swallow(event);
    held = false;
    if (event.metaKey || event.ctrlKey || event.altKey || !listening() || typing(event)) return;
    held = true;
    swallow(event);
    stop();
  }
  // An input method can deliver the space on its own.
  const input = (event: InputEvent) => { if (held && event.data?.endsWith(' ')) swallow(event); };
  const forget = () => { held = false; };
  host.addEventListener('keydown', key, first);
  host.addEventListener('keyup', key, first);
  host.addEventListener('beforeinput', input, first);
  host.addEventListener('blur', forget);
  return () => {
    host.removeEventListener('keydown', key, first);
    host.removeEventListener('keyup', key, first);
    host.removeEventListener('beforeinput', input, first);
    host.removeEventListener('blur', forget);
  };
}

/**
 * Whether someone is in the middle of writing. Taking the board takes the focus as well, and many fields save what is in
 * them when they lose it, so speech has to wait. A field that is only focused does not count.
 */
export function watchWriting(host: Window): { writing: () => boolean; off: () => void } {
  let field: Element | null = null;
  const begin = (event: Event) => { const at = target(event); if (at?.closest?.(texts)) field = at; };
  host.addEventListener('input', begin, true);
  return {
    writing() {
      if (!field || host.document.activeElement !== field) { field = null; return false; }
      if (field.matches('[data-title-ready]')) return false;
      // Emptied, a message was sent. On the board an empty name is about to be written anew.
      return !!((field as HTMLInputElement).value ?? field.textContent) || !!field.closest('.canvas');
    },
    off() { host.removeEventListener('input', begin, true); field = null; },
  };
}

/** Whether the user is moving something by hand. A hover, and a click that stays where it is, only point. */
export interface Hand {
  /** A button is down on something other than the panel. */
  held(): boolean;
  /** Something was being dragged at some moment between the two, on the clock of performance.now(). */
  during(from: number, to: number): boolean;
}

const FAR = 4, KEPT = 90_000;

/** Taking the board ends a drag, so speech has to know of one. The lock keeps presses it uses up from getting here. */
export function watchHand(host: Window): Hand & { off: () => void } {
  let down: { id: number; x: number; y: number; at: number; moved: boolean } | undefined, carried = false;
  let drags: { from: number; to: number }[] = [];
  const mine = (event: Event) => !!((event.composedPath?.()[0] ?? event.target) as Element | null)?.closest?.('[data-submarine-control]');
  function end(at: number) {
    if (down?.moved) drags = [...drags.filter((drag) => drag.to > at - KEPT), { from: down.at, to: at }];
    down = undefined; carried = false;
  }
  const heard: Record<string, (event: Event) => void> = {
    pointerdown(event) {
      const { pointerId: id, clientX: x, clientY: y } = event as PointerEvent;
      if ((!down || down.id === id) && !mine(event)) down = { id, x, y, at: event.timeStamp, moved: false };
    },
    pointermove(event) {
      const { pointerId, clientX, clientY, buttons } = event as PointerEvent;
      if (!down || down.id !== pointerId || carried) return;
      // Let go outside the window.
      if (!buttons) return end(event.timeStamp);
      if (Math.hypot(clientX - down.x, clientY - down.y) >= FAR) down.moved = true;
    },
    pointerup(event) { if (down?.id === (event as PointerEvent).pointerId) end(event.timeStamp); },
    // The browser takes the pointer when something is dragged out of a list. That goes on until dragend.
    pointercancel(event) { if (!carried && down?.id === (event as PointerEvent).pointerId) end(event.timeStamp); },
    dragstart() { if (down) { down.moved = true; carried = true; } },
    dragend(event) { if (carried) end(event.timeStamp); },
    blur(event) { if (event.target === host || !event.target) end(event.timeStamp); },
  };
  for (const [type, hear] of Object.entries(heard)) host.addEventListener(type, hear, true);
  return {
    held: () => !!down,
    during: (from, to) => !!down?.moved && down.at < to || drags.some((drag) => drag.from < to && drag.to > from),
    off() { for (const [type, hear] of Object.entries(heard)) host.removeEventListener(type, hear, true); down = undefined; drags = []; },
  };
}

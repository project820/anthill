/** What the buttons of a card were drawn for: one proposal in one piece of work. A question has no proposal yet. */
export interface Card { turn: string; id?: string }

/** So long a card has to be there before it can be meant. A press on its way to the last card comes sooner, and so does the second half of a double click. */
export const READ = 500;
const same = (card: Card | undefined) => card && card.turn + '|' + (card.id ?? '');

/** Tells whether a press was meant for the card that is there when it ends. */
export function cardPress(now: () => number) {
  let shown: string | undefined, since = 0, began: string | undefined;
  return {
    show(card: Card | undefined) {
      if (same(card) === shown) return;
      shown = same(card); since = now();
    },
    down(card: Card) { began = same(card); },
    /** pointer: false for a press made with the keyboard, which has no beginning of its own. */
    up(card: Card, pointer: boolean): boolean {
      const from = began, to = same(card);
      began = undefined;
      return to === shown && now() - since >= READ && (!pointer || from === to);
    },
  };
}

/** What a button does that was drawn for this card. The one that hears the end of a press may have been drawn for another. */
export function cardButton(press: ReturnType<typeof cardPress>, card: Card, meant: (card: Card) => void, changed: () => void) {
  return {
    onPointerDown: () => press.down(card),
    onClick: (event: { detail: number }) => { if (press.up(card, event.detail > 0)) meant(card); else changed(); },
  };
}

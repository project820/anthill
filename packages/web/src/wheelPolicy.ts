// One rule for every canvas: the wheel zooms at the pointer, the wheel button
// pans, and the left button selects. Holding Space pans too, for trackpads.
export const canvasWheel = { panOnScroll: false, zoomOnScroll: true, zoomOnDoubleClick: false } as const;
/** Nothing can be selected with a finger or on a read-only board, so a plain drag pans there. */
export function canvasDrag(selects: boolean) {
  return selects ? { panOnDrag: [1], selectionOnDrag: true } : { panOnDrag: [0, 1], selectionOnDrag: false };
}

type Spot = { x: number; y: number; width: number; height: number };

/** The nodes a circle on the board goes around: those with their middle inside it. People draw them wide or tall, so it is an ellipse. */
export function ringed(placed: ReadonlyMap<string, Spot>, center: { x: number; y: number }, { rx, ry }: { rx: number; ry: number }, skip: (id: string) => boolean): string[] {
  if (!(rx > 0 && ry > 0)) return [];
  return [...placed].filter(([id, box]) => !skip(id) && ((box.x + box.width / 2 - center.x) / rx) ** 2 + ((box.y + box.height / 2 - center.y) / ry) ** 2 <= 1).map(([id]) => id);
}

/** How far the view has to move for a box to be seen whole, above what covers the bottom of the board. Nothing when it already is. */
export function intoView(box: Spot, frame: { width: number; height: number }, below: number): { x: number; y: number } {
  const side = 24, top = 64, right = box.x + box.width, bottom = box.y + box.height;
  return {
    x: box.x < side ? side - box.x : Math.max(Math.min(0, frame.width - side - right), side - box.x),
    y: box.y < top ? top - box.y : Math.max(Math.min(0, frame.height - below - bottom), top - box.y),
  };
}

/** The view that shows all of these at once above what covers the bottom, moved and made smaller only as far as it takes. least: any smaller and it cannot be read. */
export function allInView(boxes: readonly Spot[], { x, y, zoom }: { x: number; y: number; zoom: number }, frame: { width: number; height: number }, below: number, least: number) {
  const left = Math.min(...boxes.map((box) => box.x)), top = Math.min(...boxes.map((box) => box.y));
  const width = Math.max(...boxes.map((box) => box.x + box.width)) - left, height = Math.max(...boxes.map((box) => box.y + box.height)) - top;
  const near = Math.min(zoom, Math.max(least, Math.min((frame.width - 48) / width, (frame.height - below - 64) / height)));
  // The middle stays where it is while the size changes.
  const at = { x: x + (left + width / 2) * (zoom - near), y: y + (top + height / 2) * (zoom - near) };
  const move = intoView({ x: at.x + left * near, y: at.y + top * near, width: width * near, height: height * near }, frame, below);
  return { x: at.x + move.x, y: at.y + move.y, zoom: near };
}

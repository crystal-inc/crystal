/**
 * Run after the browser has had a chance to composite work already drawn.
 * A RAF callback itself is before paint. A new task after it is outside
 * that rendering update. This is not a native drawable receipt.
 */
export function afterCanvasPaintOpportunity(): Promise<void> {
  return new Promise<void>((shown) =>
    requestAnimationFrame(() => setTimeout(shown, 0)),
  );
}

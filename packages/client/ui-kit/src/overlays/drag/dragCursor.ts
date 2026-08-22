/**
 * Hold one cursor for the length of a drag, without writing it to `<body>`.
 *
 * The obvious way to keep a resize cursor while the pointer wanders off the
 * handle is `document.body.style.cursor = …`. It is also expensive: `cursor` is
 * an INHERITED property, so writing it on `<body>` invalidates the computed
 * style of every element in the document. Blink absorbs that; WebKit does not —
 * measured on this app's editor at 1200x800 @2x, the write cost a single
 * ~280ms frame at the moment the handle was grabbed, against ~0ms in Chromium.
 * That is one line accounting for the whole of a visible grab stall in the
 * WKWebView shell while the browser build felt fine.
 *
 * So the cursor is carried by ONE element instead: a viewport-sized layer on
 * top, whose own `cursor` is what the pointer resolves against. Style
 * invalidation is bounded to that node, and the document's tree is untouched.
 *
 * Two things about it are load-bearing and easy to "tidy" into breakage:
 *
 * - It must NOT be `pointer-events: none`. A layer that is not hit-tested does
 *   not supply a cursor either, which is the entire job.
 * - Because it IS hit-tested, it covers whatever is beneath — so the drag it
 *   serves must already own the pointer via `setPointerCapture`. Without
 *   capture, moves would land on this layer instead of the handle and the drag
 *   would die on the first pixel. Callers install it only once capture is held.
 */
export function holdDragCursor(cursor: string): () => void {
  const layer = document.createElement('div');
  // Set properties rather than `cssText` so `cursor` stays a value and can
  // never close the declaration and open another.
  layer.style.position = 'fixed';
  layer.style.inset = '0';
  layer.style.zIndex = '2147483647';
  layer.style.cursor = cursor;
  document.body.appendChild(layer);

  let released = false;
  return () => {
    // Idempotent: pointerup and pointercancel both end a drag, and a component
    // may unmount mid-gesture. Releasing twice must not throw or strip a layer
    // a LATER drag has since installed.
    if (released) return;
    released = true;
    layer.remove();
  };
}

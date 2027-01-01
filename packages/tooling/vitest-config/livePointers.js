// Setup for tests in jsdom. Like a browser, jsdom (since 31.3) refuses to capture a pointer it does
// not know, but the only one it knows is the mouse, pointer 1. In a browser a pointer that is pressed
// is known, whatever its id, so here one is from the `pointerdown` a test makes for it.
const MOUSE = 1;
const live = new Set();
window.addEventListener(
  'pointerdown',
  (event) => live.add(event.pointerId ?? 0),
  { capture: true },
);

for (const method of ['setPointerCapture', 'releasePointerCapture']) {
  const original = Element.prototype[method];
  Element.prototype[method] = function (pointerId) {
    original.call(this, live.has(pointerId ?? 0) ? MOUSE : pointerId);
  };
}

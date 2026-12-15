/**
 * jsdom has no `Range` geometry. Browsers keep a contenteditable's selection
 * when it loses focus, and so does jsdom since v31, so ProseMirror's scroll to
 * that selection measures a `Range` after a blurred edit. Empty geometry, as
 * for elements: DOM tests never assert layout.
 */
if (typeof Range.prototype.getClientRects !== 'function')
  Object.defineProperty(Range.prototype, 'getClientRects', {
    configurable: true,
    writable: true,
    value: () => document.createElement('span').getClientRects(),
  });
if (typeof Range.prototype.getBoundingClientRect !== 'function')
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
    configurable: true,
    writable: true,
    value: () => new DOMRect(),
  });

/**
 * jsdom has no `Selection.modify`, which every browser the product ships to
 * implements. ProseMirror calls it without a guard when a mouse press lands on
 * a line boundary: it moves the caret by one `lineboundary` to choose the
 * side, and if the caret did not reach the target it writes the plain
 * selection instead. jsdom has no lines to move across, so the stand-in moves
 * nothing and ProseMirror takes that plain-selection path.
 */
if (typeof Selection.prototype.modify !== 'function')
  Object.defineProperty(Selection.prototype, 'modify', {
    configurable: true,
    writable: true,
    value: () => undefined,
  });

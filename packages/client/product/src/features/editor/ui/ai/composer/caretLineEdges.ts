/** Whether a collapsed caret sits on the first or the last visual line of `root`, wrapped lines included. */
export function caretLineEdges(
  root: Element,
): Readonly<{ onFirstLine: boolean; onLastLine: boolean }> {
  // A textarea keeps its caret out of the document selection; lines are its breaks.
  if (root instanceof HTMLTextAreaElement) {
    const { value, selectionStart, selectionEnd } = root;
    if (selectionStart !== selectionEnd)
      return { onFirstLine: false, onLastLine: false };
    return {
      onFirstLine: !value.slice(0, selectionStart).includes('\n'),
      onLastLine: !value.slice(selectionEnd).includes('\n'),
    };
  }
  const selection = root.ownerDocument.getSelection();
  if (!selection || selection.rangeCount === 0)
    return { onFirstLine: true, onLastLine: true };
  const range = selection.getRangeAt(0);
  if (!range.collapsed || !root.contains(range.startContainer))
    return { onFirstLine: false, onLastLine: false };
  const content = root.ownerDocument.createRange();
  content.selectNodeContents(root);
  const lines = content.getClientRects();
  const caret =
    range.getClientRects()[0] ??
    (range.startContainer instanceof Element
      ? range.startContainer.getBoundingClientRect()
      : undefined);
  // Nothing measurable (an empty editor, a layout-less environment): one line.
  if (lines.length === 0 || !caret || caret.height === 0)
    return { onFirstLine: true, onLastLine: true };
  const tolerance = caret.height / 2;
  return {
    onFirstLine: caret.top - lines[0]!.top < tolerance,
    onLastLine: lines[lines.length - 1]!.bottom - caret.bottom < tolerance,
  };
}

/** Release focus and the editing selection before canvas/panel handlers consume the pointer event. */
export function bindComposerFocus(root: HTMLElement) {
  const document = root.ownerDocument;
  const outsidePointer = (event: PointerEvent) => {
    const input = root.querySelector<HTMLElement>(
      'textarea, [contenteditable=true]',
    );
    if (!input) return;
    const surface = input.closest('.ai-prompt-editor') ?? input;
    if (event.composedPath().includes(surface)) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && input.contains(active)) active.blur();
    // WebKit can reactivate a blurred editing host on the next keypress while
    // its DOM caret/selection remains there. Keep only the editor's internal
    // selection so explicit refocus can restore it, without accepting typing.
    const selection = document.getSelection();
    if (
      selection &&
      (input.contains(selection.anchorNode) ||
        input.contains(selection.focusNode))
    )
      selection.removeAllRanges();
  };
  document.addEventListener('pointerdown', outsidePointer, true);
  return () =>
    document.removeEventListener('pointerdown', outsidePointer, true);
}

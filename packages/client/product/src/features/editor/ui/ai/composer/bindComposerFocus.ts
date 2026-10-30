/** Blur before canvas/panel handlers consume the pointer event; their default handling stays intact. */
export function bindComposerFocus(root: HTMLElement) {
  const document = root.ownerDocument;
  const outsidePointer = (event: PointerEvent) => {
    const active = document.activeElement;
    if (
      !(active instanceof HTMLElement) ||
      !root.contains(active) ||
      !active.matches('textarea, [contenteditable=true]')
    )
      return;
    const input = active.closest('.ai-prompt-editor') ?? active;
    if (!event.composedPath().includes(input)) active.blur();
  };
  document.addEventListener('pointerdown', outsidePointer, true);
  return () =>
    document.removeEventListener('pointerdown', outsidePointer, true);
}

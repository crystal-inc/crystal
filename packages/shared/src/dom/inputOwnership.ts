/** Native controls and rich editors own keyboard and clipboard input. */
export function isInputTarget(
  target: EventTarget | null = typeof document === 'undefined'
    ? null
    : document.activeElement,
): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element))
    return false;
  const control = target.closest('input, textarea, select, [contenteditable]');
  if (!control) return (target as HTMLElement).isContentEditable === true;
  return (
    !control.hasAttribute('contenteditable') ||
    control.getAttribute('contenteditable') !== 'false'
  );
}

/** Use both the frozen dispatch path and focus; native events may target window. */
export function isInputOwnedEvent(event: Event): boolean {
  if (
    event.defaultPrevented ||
    isInputTarget(event.target) ||
    event.composedPath().some(isInputTarget)
  )
    return true;
  const document =
    (typeof Node !== 'undefined' && event.target instanceof Node
      ? event.target.ownerDocument
      : null) ?? globalThis.document;
  return isInputTarget(document?.activeElement ?? null);
}

import { markInputDismissal } from '@repo/shared';

/** What a press inside the composer acts on itself; anywhere else in it belongs to the input. */
const OWN_TARGET =
  'button, a[href], input, select, textarea, label, [contenteditable=true], [role=button], [role=combobox], [role=option], [role=menuitem], [tabindex]:not([tabindex="-1"]), .ai-prompt-editor';

/**
 * A press on the composer's empty area puts the caret in its input (at the end, unless the input
 * already has it); a press outside the composer releases focus and the editing selection before
 * canvas/panel handlers consume the pointer event.
 */
export function bindComposerFocus(root: HTMLElement, focusEditor: () => void) {
  const document = root.ownerDocument;
  const findInput = () =>
    root.querySelector<HTMLElement>('textarea, [contenteditable=true]');
  const onEmptyArea = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Element) || !root.contains(target)) return false;
    const own = target.closest(OWN_TARGET);
    return own === null || !root.contains(own);
  };
  const outsidePointer = (event: PointerEvent) => {
    const input = findInput();
    if (!input) return;
    const surface = input.closest('.ai-prompt-editor') ?? input;
    if (event.composedPath().includes(surface) || onEmptyArea(event)) return;
    const active = document.activeElement;
    const ownsFocus = active instanceof HTMLElement && input.contains(active);
    if (ownsFocus) active.blur();
    // WebKit can reactivate a blurred editing host on the next keypress while
    // its DOM caret/selection remains there. Keep only the editor's internal
    // selection so explicit refocus can restore it, without accepting typing.
    const selection = document.getSelection();
    const ownsSelection =
      selection !== null &&
      (input.contains(selection.anchorNode) ||
        input.contains(selection.focusNode));
    if (ownsFocus || ownsSelection) markInputDismissal(event);
    if (ownsSelection) selection.removeAllRanges();
  };
  const emptyAreaPress = (event: MouseEvent) => {
    if (event.button !== 0 || !onEmptyArea(event)) return;
    const input = findInput();
    if (!input) return;
    // Keep the browser from moving focus to the body.
    event.preventDefault();
    if (input.contains(document.activeElement)) return;
    if (input instanceof HTMLTextAreaElement) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    } else focusEditor();
  };
  document.addEventListener('pointerdown', outsidePointer, true);
  root.addEventListener('mousedown', emptyAreaPress);
  return () => {
    document.removeEventListener('pointerdown', outsidePointer, true);
    root.removeEventListener('mousedown', emptyAreaPress);
  };
}

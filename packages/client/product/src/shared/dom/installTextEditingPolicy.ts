/** One app-wide policy, including portalled controls and editors mounted after startup. */
export function installTextEditingPolicy(document: Document) {
  const configure = (element: Element | null) => {
    const input = element?.closest('input, textarea, [contenteditable]');
    if (!input || input.getAttribute('contenteditable') === 'false') return;
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('spellcheck', 'false');
  };
  const focus = (event: FocusEvent) => {
    const target = event
      .composedPath()
      .find((node): node is Element => node instanceof Element);
    configure(target ?? null);
  };
  // Autocorrect does not inherit from an arbitrary app wrapper. Set the policy
  // on the actual editing host before its own focus handlers process input.
  document.addEventListener('focus', focus, true);
  configure(document.activeElement);
  return () => document.removeEventListener('focus', focus, true);
}

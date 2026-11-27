/** Whether the page is hidden: a hidden tab or WebView renders no frames. */
export function isDocumentHidden(): boolean {
  return (
    typeof document !== 'undefined' && document.visibilityState === 'hidden'
  );
}

/** Call `listener` once the page is hidden; answers the unsubscribe. */
export function onDocumentHidden(listener: () => void): () => void {
  if (typeof document === 'undefined') return () => {};
  const onChange = () => {
    if (isDocumentHidden()) listener();
  };
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}

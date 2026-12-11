export function requestDocumentPages() {
  window.dispatchEvent(new Event('crystal:document-pages'));
}
export function subscribeDocumentPages(listener: () => void) {
  window.addEventListener('crystal:document-pages', listener);
  return () => window.removeEventListener('crystal:document-pages', listener);
}

const PALETTE_EVENT = 'crystal:tab-palette';
export function requestTabPalette() {
  window.dispatchEvent(new Event(PALETTE_EVENT));
}
export function subscribeTabPalette(listener: () => void) {
  window.addEventListener(PALETTE_EVENT, listener);
  return () => window.removeEventListener(PALETTE_EVENT, listener);
}

export function requestDocumentPages() {
  window.dispatchEvent(new Event('crystal:document-pages'));
}
export function subscribeDocumentPages(listener: () => void) {
  window.addEventListener('crystal:document-pages', listener);
  return () => window.removeEventListener('crystal:document-pages', listener);
}

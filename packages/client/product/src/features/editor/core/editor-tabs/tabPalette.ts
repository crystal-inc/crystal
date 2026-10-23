export type TabPaletteTarget = 'main' | 'side';
const PALETTE_EVENT = 'crystal:tab-palette';
export function requestTabPalette(target: TabPaletteTarget = 'main') {
  window.dispatchEvent(new CustomEvent(PALETTE_EVENT, { detail: target }));
}
export function subscribeTabPalette(
  listener: (target: TabPaletteTarget) => void,
) {
  const receive = (event: Event) => {
    if (
      event instanceof CustomEvent &&
      (event.detail === 'main' || event.detail === 'side')
    )
      listener(event.detail);
  };
  window.addEventListener(PALETTE_EVENT, receive);
  return () => window.removeEventListener(PALETTE_EVENT, receive);
}

export function requestDocumentPages() {
  window.dispatchEvent(new Event('crystal:document-pages'));
}
export function subscribeDocumentPages(listener: () => void) {
  window.addEventListener('crystal:document-pages', listener);
  return () => window.removeEventListener('crystal:document-pages', listener);
}

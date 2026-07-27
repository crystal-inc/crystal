const ZOOM_LOCK = 'maximum-scale=1, user-scalable=no';

/** Pins the webview's viewport so a pinch can't zoom the SHELL — canvas zoom is
 *  the editor's own gesture. Restores the original `content` on teardown.
 *
 *  Viewport only: the OS-specific root class is a separate concern and lives in
 *  `nativePlatformClass.ts`. */
export function configureTauriViewport(document: Document): () => void {
  const meta = document.querySelector('meta[name="viewport"]');
  if (!meta) return () => {};

  const originalContent = meta.getAttribute('content');
  const content = originalContent ?? '';
  if (!content.includes('user-scalable')) {
    meta.setAttribute(
      'content',
      content ? `${content}, ${ZOOM_LOCK}` : ZOOM_LOCK,
    );
  }

  return () => {
    if (originalContent === null) meta.removeAttribute('content');
    else meta.setAttribute('content', originalContent);
  };
}

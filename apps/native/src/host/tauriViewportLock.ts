const ZOOM_LOCK = 'maximum-scale=1, user-scalable=no';

export function configureTauriViewport(document: Document): () => void {
  const meta = document.querySelector('meta[name="viewport"]');
  if (!meta) return () => {};

  const originalContent = meta.getAttribute('content');
  const content = originalContent ?? '';
  if (!content.includes('user-scalable')) {
    meta.setAttribute('content', content ? `${content}, ${ZOOM_LOCK}` : ZOOM_LOCK);
  }

  return () => {
    if (originalContent === null) meta.removeAttribute('content');
    else meta.setAttribute('content', originalContent);
  };
}

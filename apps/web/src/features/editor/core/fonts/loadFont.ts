const loaded = new Set<string>();

export function loadGoogleFont(family: string, weights?: number[]): void {
  // Defensive ENVIRONMENT guard — not text-rendering logic. `loadGoogleFont` is
  // now also called from the import orchestration flows (web-import / .fig
  // import) to preload the font families an imported document uses; those flows
  // are exercised by tests that run under node, where `document` and the Font
  // Loading API don't exist, so an unguarded call throws. Browser behavior is
  // unchanged: when `document` exists the full loader below runs exactly as before.
  if (typeof document === 'undefined') return;

  const key = `${family}:${(weights ?? [400]).join(',')}`;
  if (loaded.has(key)) return;
  loaded.add(key);

  const weightStr = (weights ?? [400]).join(';');
  const encoded = encodeURIComponent(family).replace(/%20/g, '+');
  const url = `https://fonts.googleapis.com/css2?family=${encoded}:wght@${weightStr}&display=swap`;

  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = url;
  // Injecting the @font-face CSS is not enough for canvas/PixiJS: unlike DOM
  // text, canvas rendering does not trigger the font file download. Once the
  // stylesheet is parsed, explicitly request each weight via the Font Loading
  // API so the face actually downloads and a `document.fonts` `loadingdone`
  // fires (the canvas re-renders off that — see useCanvasEngine).
  link.addEventListener('load', () => {
    for (const w of weights ?? [400]) {
      document.fonts?.load?.(`${w} 1em "${family}"`).catch(() => {});
    }
  });
  document.head.appendChild(link);
}

export function loadGoogleFontPreview(family: string): void {
  loadGoogleFont(family, [400]);
}

/** The canvas accent is required by the synchronous render-core theme bridge. */
export function readCanvasSelectionToken(style: CSSStyleDeclaration): string {
  const selection = style.getPropertyValue('--selection').trim();
  if (!selection) {
    throw new Error('Missing required --selection canvas color token');
  }
  return selection;
}

/**
 * Start only when the current document has applied its required canvas styles.
 * Stylesheet events can precede unrelated images/fonts: never wait for those
 * once the token is available. No readiness is retained beyond this owner.
 */
export function runWhenCanvasStylesReady(
  document: Document,
  signal: AbortSignal,
  ready: () => void,
  failed: (error: unknown) => void,
): () => void {
  let disposed = false;
  const view = document.defaultView;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    document.removeEventListener('load', stylesheetSettled, true);
    document.removeEventListener('error', stylesheetSettled, true);
    document.removeEventListener('DOMContentLoaded', check);
    view?.removeEventListener('load', check);
    signal.removeEventListener('abort', dispose);
  };
  const check = (): void => {
    if (disposed) return;
    if (signal.aborted) {
      dispose();
      return;
    }
    let available = false;
    try {
      available = Boolean(
        view
          ?.getComputedStyle(document.documentElement)
          .getPropertyValue('--selection')
          .trim(),
      );
    } catch (error) {
      dispose();
      failed(error);
      return;
    }
    if (available) {
      dispose();
      ready();
    } else if (!view || document.readyState === 'complete') {
      dispose();
      failed(new Error('Missing required --selection canvas color token'));
    }
  };
  const stylesheetSettled = (event: Event): void => {
    const target = event.target;
    if (
      view &&
      target instanceof view.Element &&
      target.matches('link[rel~="stylesheet"]')
    )
      check();
  };
  // Register before inspecting so completion cannot be missed. The ordinary
  // ready path synchronously removes these listeners and starts immediately.
  document.addEventListener('load', stylesheetSettled, true);
  document.addEventListener('error', stylesheetSettled, true);
  document.addEventListener('DOMContentLoaded', check);
  view?.addEventListener('load', check);
  signal.addEventListener('abort', dispose, { once: true });
  check();
  return dispose;
}

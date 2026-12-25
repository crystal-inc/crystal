/**
 * Hands one landing event to the site's own relay. It carries no cookies and
 * no referrer: the relay forwards only what its parser admits.
 */
export function sendAnalyticsEvent(endpoint: string, body: object): void {
  void fetch(endpoint, {
    method: 'POST',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    keepalive: true,
  }).catch(() => undefined);
}

/**
 * Runs `callback` once, the first time the page is visible: a page opened in
 * a background tab is counted only when it is looked at.
 */
export function whenPageFirstVisible(callback: () => void): () => void {
  function onVisible() {
    if (document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', onVisible);
    callback();
  }

  document.addEventListener('visibilitychange', onVisible);
  onVisible();
  return () => document.removeEventListener('visibilitychange', onVisible);
}

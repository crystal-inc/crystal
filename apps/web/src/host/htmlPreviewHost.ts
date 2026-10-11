import type { HtmlPreviewHost } from '@repo/product/platform';

/** Live preview URLs belong to this host until their tab closes or the host is disposed. */
export function createWebHtmlPreviewHost(): HtmlPreviewHost {
  const previews = new Map<Window, string>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let disposed = false;
  const release = (tab: Window, url: string) => {
    URL.revokeObjectURL(url);
    previews.delete(tab);
  };
  const stopTimer = () => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };
  const dispose = () => {
    disposed = true;
    stopTimer();
    for (const [tab, url] of previews) release(tab, url);
    window.removeEventListener('pagehide', onPageHide);
  };
  const onPageHide = (event: PageTransitionEvent) => {
    if (!event.persisted) dispose();
  };
  return {
    async open(html) {
      if (disposed) throw new Error('Browser preview host is closed.');
      // Reserve synchronously. `noopener` in window.open returns null even on success,
      // so disconnect the initial blank page before navigating to scriptless content.
      const tab = window.open('about:blank', '_blank');
      if (!tab)
        throw new Error('Allow pop-ups to open this frame in your browser.');
      let url: string | undefined;
      try {
        tab.opener = null;
        url = URL.createObjectURL(
          new Blob([html], { type: 'text/html;charset=utf-8' }),
        );
        tab.location.replace(url);
        previews.set(tab, url);
        if (timer === undefined) {
          window.addEventListener('pagehide', onPageHide);
          timer = setInterval(() => {
            for (const [preview, value] of previews) {
              if (preview.closed) release(preview, value);
            }
            if (previews.size === 0) {
              stopTimer();
              window.removeEventListener('pagehide', onPageHide);
            }
          }, 1000);
        }
      } catch (error) {
        if (url) URL.revokeObjectURL(url);
        tab.close();
        throw error;
      }
    },
    dispose,
  };
}

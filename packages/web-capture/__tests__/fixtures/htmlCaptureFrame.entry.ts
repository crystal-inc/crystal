import { capturePage, type CaptureResult } from '../../src';
import { openHtmlCaptureFrame } from '../../src/hosts/iframe';

const VIEWPORT = { width: 1440, height: 900 };

/** What the app does with an HTML file, for the frame's browser tests. */
async function captureHtml(
  html: string,
  selector?: string,
): Promise<CaptureResult & { title: string; framesLeft: number }> {
  const { host, dispose } = await openHtmlCaptureFrame(html, {
    viewport: VIEWPORT,
    normalizeFont: async () => null,
  });
  let result: CaptureResult;
  let title: string;
  try {
    result = await capturePage(host, {
      viewport: { ...VIEWPORT, pixelRatio: 1, fullHeight: !selector },
      probeControls: false,
      ...(selector ? { root: { selector } } : {}),
    });
    title = await host.evaluate(() => document.title, undefined);
  } finally {
    dispose();
  }
  return {
    ...result,
    title,
    framesLeft: document.querySelectorAll('iframe').length,
  };
}

/** Whether a closure in the frame can reach the app, and what a disposed frame answers. */
async function probeIsolation() {
  const { host, dispose } = await openHtmlCaptureFrame('<p>x</p>', {
    viewport: VIEWPORT,
    normalizeFont: async () => null,
  });
  const reach = await host.evaluate(() => {
    const refused = (read: () => unknown) => {
      try {
        read();
        return false;
      } catch {
        return true;
      }
    };
    return {
      parent: refused(() => parent.document.title),
      storage: refused(() => localStorage.length),
      base: document.baseURI,
    };
  }, undefined);
  const pending = host
    .evaluate(() => new Promise<void>(() => {}), undefined)
    .then(
      () => 'answered',
      (error: Error) => error.name,
    );
  dispose();
  return { reach, pending: await pending };
}

/** What the frame's page tells other servers, and whether its scrollbar takes room. */
async function probePage(html: string) {
  const { host, dispose } = await openHtmlCaptureFrame(html, {
    viewport: VIEWPORT,
    normalizeFont: async () => null,
  });
  try {
    return await host.evaluate(
      () => ({
        policies: [
          ...[...document.querySelectorAll('meta[name="referrer" i]')].map(
            (meta) => meta.getAttribute('content'),
          ),
          ...[...document.images].map((image) => image.referrerPolicy),
        ],
        scrollbar: getComputedStyle(document.documentElement).scrollbarWidth,
      }),
      undefined,
    );
  } finally {
    dispose();
  }
}

Object.assign(globalThis, { captureHtml, probeIsolation, probePage });

import {
  CaptureFailedError,
  type CaptureHost,
  type LoadedAssetKind,
} from '../capture-host';
import {
  capturedResourceByteLimit,
  DEFAULT_CAPTURE_LIMITS,
  type CaptureLimits,
} from '../capture-limits';
import { fetchAssetInPage } from '../in-page/fetch-asset';
import { rasterizeSvgFillInPage } from '../in-page/rasterize-svg-fill';
import { rasterImageSize } from '../resources/raster-image-size';
import { readProtectedStyleSheets } from '../resources/read-protected-style-sheets';
import { closureSource } from './closure-source';

export interface HtmlCaptureFrameOptions {
  viewport: { width: number; height: number };
  normalizeFont: CaptureHost['normalizeFont'];
  /** The limits the capture runs under; the same object passed to `capturePage`. */
  limits?: CaptureLimits;
  /** Ends the wait for the frame to load; after that the capture has its own signal. */
  signal?: AbortSignal;
}

export interface HtmlCaptureFrame {
  readonly host: CaptureHost;
  /** Removes the frame; every evaluation still pending rejects. Idempotent. */
  dispose(): void;
}

/** How long a frame may take to load before it is captured as it stands. */
const LOAD_MS = 10_000;

/** An address nothing answers: a file's own relative references have no folder to resolve in. */
const NOWHERE = 'https://imported-file.invalid/';

/** What an imported document must not bring: code, other documents, and policies of its own. */
const REMOVED =
  'script, iframe, frame, object, embed, meta[http-equiv], link[rel~="preload" i], link[rel~="modulepreload" i]';

/** The frame's end of the port. Runs before anything imported; the nonce is its own. */
const BOOTSTRAP = `addEventListener('message', (event) => {
  const port = event.ports[0];
  if (!port) return;
  port.onmessage = async ({ data }) => {
    try {
      const value = await (0, eval)('(' + data.source + ')')(JSON.parse(data.arg));
      port.postMessage({ id: data.id, json: JSON.stringify(value) });
    } catch (error) {
      port.postMessage({ id: data.id, error: String((error && error.message) || error) });
    }
  };
  port.postMessage({ ready: true });
}, { once: true });`;

/**
 * The document the frame loads: the imported HTML without its code, under a policy that runs
 * only our bootstrap and reaches the network only for https images, styles and fonts.
 */
function frameDocument(html: string): string {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  for (const element of parsed.querySelectorAll(REMOVED)) element.remove();
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  const policy = parsed.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = [
    "default-src 'none'",
    'img-src https: data: blob:',
    "style-src 'unsafe-inline' https: data:",
    'font-src https: data:',
    'connect-src https: data:',
    `script-src 'nonce-${nonce}' 'unsafe-eval'`,
    "form-action 'none'",
  ].join('; ');
  const bootstrap = parsed.createElement('script');
  bootstrap.setAttribute('nonce', nonce);
  bootstrap.textContent = BOOTSTRAP;
  const first: Element[] = [policy, bootstrap];
  const base = parsed.querySelector('base[href]');
  if (!/^https:\/\//i.test(base?.getAttribute('href') ?? '')) {
    base?.remove();
    // Without one, a srcdoc resolves relative references against the app itself.
    const nowhere = parsed.createElement('base');
    nowhere.setAttribute('href', NOWHERE);
    first.push(nowhere);
  }
  parsed.head.prepend(...first);
  // A document without a doctype lays out in quirks mode, and keeps doing so.
  const doctype = parsed.compatMode === 'CSS1Compat' ? '<!doctype html>' : '';
  return doctype + parsed.documentElement.outerHTML;
}

/**
 * Loads HTML that nobody vouches for in a sandboxed iframe and drives it as a `CaptureHost`.
 *
 * The frame has an opaque origin (`allow-scripts` alone): no cookies, no storage, no reach into
 * the app. The imported document's own scripts and handlers never run; the capture's closures
 * arrive over a private `MessagePort`. The page cannot be photographed (`capturesPixels: false`).
 *
 * The frame is laid out at `viewport` whatever the window's size, invisible and inert.
 */
export async function openHtmlCaptureFrame(
  html: string,
  {
    viewport,
    normalizeFont,
    limits = DEFAULT_CAPTURE_LIMITS,
    signal,
  }: HtmlCaptureFrameOptions,
): Promise<HtmlCaptureFrame> {
  signal?.throwIfAborted();
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('aria-hidden', 'true');
  frame.title = 'Import';
  frame.tabIndex = -1;
  frame.inert = true;
  frame.style.cssText = `position:fixed;left:0;top:0;width:${viewport.width}px;height:${viewport.height}px;max-width:none;border:0;opacity:0;pointer-events:none;color-scheme:light`;
  const { port1: port, port2: remote } = new MessageChannel();
  const pending = new Map<
    number,
    { resolve(json: string | undefined): void; reject(error: Error): void }
  >();
  let disposed = false;
  let calls = 0;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    port.close();
    frame.remove();
    for (const call of pending.values())
      call.reject(new CaptureFailedError('the capture frame was closed'));
    pending.clear();
  };

  try {
    frame.srcdoc = frameDocument(html);
    await new Promise<void>((resolve, reject) => {
      let connected = false;
      const connect = () => {
        if (connected) return;
        connected = true;
        frame.contentWindow?.postMessage(null, '*', [remote]);
      };
      const abort = () => settle(() => reject(signal!.reason as Error));
      // A stalled image holds `load` back; the bootstrap ran long before it.
      const slow = setTimeout(connect, LOAD_MS);
      const dead = setTimeout(
        () =>
          settle(() =>
            reject(new CaptureFailedError('the capture frame did not start')),
          ),
        LOAD_MS * 2,
      );
      const settle = (finish: () => void) => {
        clearTimeout(slow);
        clearTimeout(dead);
        signal?.removeEventListener('abort', abort);
        finish();
      };
      signal?.addEventListener('abort', abort, { once: true });
      frame.addEventListener('load', connect, { once: true });
      port.onmessage = ({
        data,
      }: MessageEvent<{
        ready?: true;
        id?: number;
        json?: string;
        error?: string;
      }>) => {
        if (data.ready) return settle(resolve);
        const call = pending.get(data.id ?? -1);
        if (!call) return;
        pending.delete(data.id!);
        if (data.error === undefined) call.resolve(data.json);
        else call.reject(new Error(data.error));
      };
      document.body.append(frame);
    });
  } catch (error) {
    dispose();
    throw error;
  }

  const evaluate = async <A, R>(
    fn: (arg: A) => R,
    arg: A,
  ): Promise<Awaited<R>> => {
    if (disposed) throw new CaptureFailedError('the capture frame was closed');
    const id = ++calls;
    const json = await new Promise<string | undefined>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      port.postMessage({
        id,
        source: closureSource(fn as (arg: never) => unknown),
        arg: JSON.stringify(arg) ?? 'null',
      });
    });
    return (json === undefined ? undefined : JSON.parse(json)) as Awaited<R>;
  };

  /** The frame's own fetch: an asset whose server does not allow any origin is unavailable. */
  const readLoadedAsset = (
    url: string,
    kind: LoadedAssetKind,
  ): Promise<string | null> =>
    url.startsWith(NOWHERE)
      ? Promise.resolve(null)
      : evaluate(fetchAssetInPage, {
          url,
          cap: capturedResourceByteLimit(limits, kind),
          timeout: Math.max(1, Math.floor(limits.maxEvaluateMs / 2)),
        }).catch(() => null);

  let keys = 0;
  return {
    dispose,
    host: {
      capturesPixels: false,
      newStateKey: () =>
        `__crystalCapture_${Date.now().toString(36)}_${keys++}`,
      evaluate,
      async captureVisualRegion({ layer, timeoutMs }) {
        // Only an SVG brings a picture of itself (its markup); nothing else can be drawn here.
        if (!layer.src?.startsWith('data:image/svg+xml')) return null;
        const drawn = await evaluate(rasterizeSvgFillInPage, {
          dataUrl: layer.src,
          edge: Math.min(
            4096,
            Math.ceil(Math.max(layer.rect.width, layer.rect.height) * 2),
          ),
          timeoutMs,
        });
        return drawn?.dataUrl ?? null;
      },
      readLoadedAsset,
      readStyleSheets: () =>
        readProtectedStyleSheets(
          evaluate,
          readLoadedAsset,
          limits.maxRetainedResourceBytes,
        ),
      normalizeFont,
      imageSize: rasterImageSize,
    },
  };
}

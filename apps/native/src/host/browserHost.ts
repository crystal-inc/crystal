import { LocalAgentCaptureImageSchema } from '@repo/api-contracts/local-ai/helper';
import { BrowserImageSchema } from '@repo/api-contracts';
import { devTrace } from '@repo/shared';
import {
  normalizeBrowserUrl,
  type BrowserCaptureFailure,
  type BrowserCaptureRequest,
  type BrowserCaptureResult,
  type BrowserHost,
  type BrowserSessionOptions,
  type ExternalBrowserHost,
} from '@repo/product/platform';
import {
  assertCapturePixelBudget,
  CaptureLimitError,
  CaptureRootNotFoundError,
  CaptureTimeoutError,
  capturePage,
  DEFAULT_CAPTURE_LIMITS,
  raceAbort,
  type CaptureHost,
  type CaptureResult,
} from '@repo/web-capture';
import {
  createNativeBrowserSession,
  type BrowserChannelFactory,
} from './browserSession';
import { createAppFontNormalizer } from './fontNormalizerHost';
import {
  CaptureTooLargeError,
  createWebViewCaptureHost,
} from '@repo/web-capture/hosts/webview';

type NativeInvoke = (
  command: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;

const CAPTURE_MESSAGES = {
  'capture-timeout': 'The page took too long to capture.',
  'capture-too-large': 'This page is too large to capture.',
  'capture-failed': 'This page could not be captured.',
  'root-not-found': "This element isn't on a fresh load of the page.",
  limit: 'This page exceeds the capture limits.',
  unavailable: 'Page capture is not available.',
  busy: 'Another capture is still running. Try again when it finishes.',
  cancelled: 'The capture was cancelled.',
} as const;

function captureFailure(
  error: keyof typeof CAPTURE_MESSAGES,
): BrowserCaptureFailure {
  return { ok: false, error, message: CAPTURE_MESSAGES[error] };
}

/** Hidden capture sessions native allows at once (`MAX_SESSIONS` in `capture_session.rs`). */
const MAX_CAPTURE_SESSIONS = 2;

/**
 * `script`, doing nothing in a document of another machine: the session runs it in
 * every document the page navigates to, and a project may redirect between the
 * names of this one. It runs before any code of the page, which cannot answer for it.
 */
const onThisMachine = (script: string) =>
  `if (/^(localhost|127(\\.\\d+){3}|\\[::1\\])$/.test(location.hostname)) {\n${script}\n}`;

/** Why native refused to open a capture session; anything unlisted is a failed capture. */
const OPEN_FAILURES: Readonly<Record<string, keyof typeof CAPTURE_MESSAGES>> = {
  'capture-session-limit': 'busy',
  'capture-session-unsupported': 'unavailable',
  'invalid-viewport': 'limit',
  // The page did not finish loading within the session's load deadline.
  'navigation-failed:timeout': 'capture-timeout',
};

/**
 * A refused `capture_session_open` as a failure. Load failures keep the `capture-failed`
 * code (the vocabulary shipped clients read) but say why the page did not load, so the
 * user or agent can tell an address nothing answers at from a page that broke the capture.
 */
function openFailure(cause: unknown): BrowserCaptureFailure {
  if (typeof cause !== 'string') return captureFailure('capture-failed');
  const known = OPEN_FAILURES[cause];
  if (known) return captureFailure(known);
  const loadFailed = (message: string): BrowserCaptureFailure => ({
    ok: false,
    error: 'capture-failed',
    message,
  });
  if (cause === 'navigation-failed:network')
    return loadFailed(
      'The page could not be reached: nothing answered at this address, or the connection failed.',
    );
  if (cause === 'navigation-failed:unsupported')
    return loadFailed(
      'This address answered with something that is not a web page.',
    );
  const status = /^navigation-failed:(\d{3})$/.exec(cause)?.[1];
  if (status) return loadFailed(`The page answered HTTP ${status}.`);
  return captureFailure('capture-failed');
}

function hasCause(
  error: unknown,
  type: abstract new (...args: never[]) => Error,
) {
  for (let at = error, depth = 0; at && depth < 8; depth++) {
    if (at instanceof type) return true;
    at = (at as { cause?: unknown }).cause;
  }
  return false;
}

/** A `capturePage` rejection as the product's failure vocabulary. */
function pageCaptureFailure(
  error: unknown,
  signal?: AbortSignal,
): BrowserCaptureFailure {
  if (signal?.aborted) return captureFailure('cancelled');
  if (error instanceof CaptureRootNotFoundError)
    return captureFailure('root-not-found');
  if (error instanceof CaptureTimeoutError)
    return captureFailure('capture-timeout');
  if (error instanceof CaptureLimitError) {
    devTrace('workspace.web-capture-limit', () => ({ reason: error.message }));
    if (import.meta.env.DEV)
      console.warn('[Web import] Capture limit', error.message);
    return captureFailure('limit');
  }
  if (hasCause(error, CaptureTooLargeError))
    return captureFailure('capture-too-large');
  return captureFailure('capture-failed');
}

/** Let native work settle late after cancellation while the caller releases its session. */
function untilCaptureAborted<T>(
  work: Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  return signal ? raceAbort(work, signal) : work;
}

function diagnosticImage(value: unknown): {
  mediaType: 'image/png' | 'image/jpeg';
  base64: string;
} {
  const match =
    typeof value === 'string'
      ? /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]*={0,2})$/.exec(value)
      : null;
  const checked = match
    ? LocalAgentCaptureImageSchema.safeParse({
        mediaType: match[1],
        base64: match[2],
      })
    : null;
  if (!checked?.success)
    throw new Error(
      'Native capture did not return a bounded diagnostic image.',
    );
  return checked.data;
}

export interface NativeBrowserHostOptions {
  readonly externalBrowsers?: ExternalBrowserHost;
  /** Only shells with an isolated guest browser can run the capture pipeline. */
  readonly enableCapture?: boolean;
  /** Event channels to native; without them the host embeds no live page. */
  readonly channel?: BrowserChannelFactory;
  /** Font normalization for page captures; defaults to a Web Worker running the wasm. */
  readonly normalizeFont?: CaptureHost['normalizeFont'];
}

/** The limits every browser capture runs under, for the pipeline and its host alike. */
const CAPTURE_LIMITS = DEFAULT_CAPTURE_LIMITS;

function capturedResult({
  layerTree,
  warnings,
}: CaptureResult): BrowserCaptureResult {
  return { ok: true, layerTree, warnings };
}

/**
 * System browser links, and over native sessions the live pages and hidden page captures a shell
 * with a guest browser offers. IPC stays in the composition root.
 */
export function createNativeBrowserHost(
  invoke: NativeInvoke,
  openExternal: (url: string) => Promise<void> = async () => {
    throw new Error('System browser unavailable.');
  },
  options: NativeBrowserHostOptions = {},
): BrowserHost {
  const { channel } = options;
  const pages: BrowserHost = {
    ...(options.externalBrowsers
      ? { externalBrowsers: options.externalBrowsers }
      : {}),
    async openExternal(url) {
      await openExternal(normalizeBrowserUrl(url));
    },
    ...(channel
      ? {
          createSession: (session: BrowserSessionOptions) =>
            createNativeBrowserSession(invoke, channel, session),
        }
      : {}),
  };
  if (options.enableCapture === false)
    return {
      ...pages,
      async checkServerCaptureOrigin(origin) {
        const answer = await invoke('browser_resolve_host', {
          url: origin,
          forServerCapture: true,
        }).catch(() => 'unknown');
        return answer === 'public' || answer === 'private' ? answer : 'unknown';
      },
    };
  const normalizeFont = options.normalizeFont ?? createAppFontNormalizer();
  let activeCaptures = 0;
  const captureHost = (sessionId: string) =>
    createWebViewCaptureHost(invoke, sessionId, normalizeFont, {
      limits: CAPTURE_LIMITS,
    });
  /**
   * One hidden capture session on `url`, holding one of the host's slots until `release`
   * (which closes it). Answers a failure, holding nothing, when it cannot open one.
   */
  const openSession = async (
    requestUrl: string,
    requestViewport: BrowserCaptureRequest['viewport'],
    signal: AbortSignal | undefined,
    pageScript?: string,
  ): Promise<
    | {
        ok: true;
        sessionId: string;
        viewport: { width: number; height: number; pixelRatio: number };
        release: () => Promise<void>;
      }
    | BrowserCaptureFailure
  > => {
    let url: string;
    const viewport = {
      width: Math.round(requestViewport.width),
      height: Math.round(requestViewport.height),
      pixelRatio: requestViewport.pixelRatio,
    };
    try {
      url = normalizeBrowserUrl(requestUrl);
      assertCapturePixelBudget(
        viewport.width,
        viewport.height,
        viewport.pixelRatio,
        CAPTURE_LIMITS,
      );
    } catch (error) {
      return error instanceof CaptureLimitError
        ? captureFailure('limit')
        : captureFailure('capture-failed');
    }
    if (signal?.aborted) return captureFailure('cancelled');
    if (activeCaptures >= MAX_CAPTURE_SESSIONS) return captureFailure('busy');
    activeCaptures++;
    let released = false;
    const free = () => {
      if (released) return;
      released = true;
      activeCaptures--;
    };
    const opening = (async () => {
      let sessionId: unknown;
      try {
        sessionId = await invoke('capture_session_open', {
          url,
          ...viewport,
          ...(pageScript === undefined ? {} : { pageScript }),
        });
      } catch (cause) {
        free();
        return openFailure(cause);
      }
      if (typeof sessionId !== 'string') {
        free();
        return captureFailure('capture-failed');
      }
      let closing: Promise<void> | undefined;
      const release = () =>
        (closing ??= (async () => {
          try {
            await invoke('capture_session_close', { sessionId });
          } catch {
            // A failed close leaves the session to its native idle timeout.
          } finally {
            free();
          }
        })());
      return { ok: true as const, sessionId, viewport, release };
    })();
    try {
      return await untilCaptureAborted(opening, signal);
    } catch (error) {
      // The app learns the session ID only after navigation. Keep its slot reserved
      // until the abandoned open fails or we can close the returned session.
      void opening.then(async (opened) => {
        if (opened.ok) await opened.release();
      });
      return pageCaptureFailure(error, signal);
    }
  };
  return {
    ...pages,
    async resolvePageHost(url) {
      // Native bounds the lookup itself; a refusal or an odd answer tells nothing.
      const answer: unknown = await invoke('browser_resolve_host', {
        url,
      }).catch(() => 'unknown');
      return answer === 'resolves' || answer === 'unresolvable'
        ? answer
        : 'unknown';
    },
    maxCaptureSessions: MAX_CAPTURE_SESSIONS,
    async openFrameSession({ url, viewport, pageScript, signal }) {
      const opened = await openSession(
        url,
        viewport,
        signal,
        pageScript === undefined ? undefined : onThisMachine(pageScript),
      );
      if (!opened.ok) return opened;
      const { sessionId, release } = opened;
      return {
        ok: true,
        session: {
          async evaluate<T>(
            source: string,
            arg: unknown,
            timeoutMs = CAPTURE_LIMITS.maxEvaluateMs,
          ) {
            const json = await invoke('capture_session_evaluate', {
              sessionId,
              source,
              argJson: JSON.stringify(arg) ?? 'null',
              timeoutMs,
            });
            if (typeof json !== 'string')
              throw new Error('evaluate-failed: the result is not JSON');
            return JSON.parse(json) as T;
          },
          close: release,
        },
      };
    },
    async captureScreenshot({ url, viewport, signal }) {
      const opened = await openSession(url, viewport, signal);
      if (!opened.ok) return opened;
      const { sessionId, viewport: loadedViewport, release } = opened;
      try {
        signal?.throwIfAborted();
        const snapshot = await untilCaptureAborted(
          invoke('capture_session_snapshot', {
            sessionId,
            rect: {
              x: 0,
              y: 0,
              width: loadedViewport.width,
              height: loadedViewport.height,
            },
          }),
          signal,
        );
        signal?.throwIfAborted();
        const image = BrowserImageSchema.safeParse(diagnosticImage(snapshot));
        return image.success
          ? { ok: true, image: image.data }
          : captureFailure('capture-too-large');
      } catch (error) {
        return pageCaptureFailure(error, signal);
      } finally {
        await release();
      }
    },
    // A fresh hidden load of the page.
    async capturePage(request: BrowserCaptureRequest) {
      const { signal } = request;
      if (
        request.screenshot &&
        (!Number.isFinite(request.screenshot.maxHeightPx) ||
          request.screenshot.maxHeightPx < 1 ||
          request.screenshot.maxHeightPx > 4096)
      )
        return captureFailure('limit');
      const opened = await openSession(request.url, request.viewport, signal);
      if (!opened.ok) return opened;
      const { sessionId, viewport, release } = opened;
      try {
        signal?.throwIfAborted();
        const result = capturedResult(
          await untilCaptureAborted(
            capturePage(captureHost(sessionId), {
              viewport: { ...viewport, fullHeight: true },
              limits: CAPTURE_LIMITS,
              // This client's import reads no scroll controls, so the page is never clicked.
              probeControls: false,
              ...(signal ? { signal } : {}),
              ...(request.rootSelector
                ? { root: { selector: request.rootSelector } }
                : {}),
            }),
            signal,
          ),
        );
        if (request.screenshot && result.ok) {
          signal?.throwIfAborted();
          // Snapshot only the visible top. Native does not scroll an off-viewport snapshot rect.
          await untilCaptureAborted(
            invoke('capture_session_evaluate', {
              sessionId,
              source:
                '() => { window.scrollTo({ left: 0, top: 0, behavior: "instant" }); return null; }',
              argJson: 'null',
              timeoutMs: CAPTURE_LIMITS.maxEvaluateMs,
            }),
            signal,
          );
          const image = await untilCaptureAborted(
            invoke('capture_session_snapshot', {
              sessionId,
              rect: {
                x: 0,
                y: 0,
                width: viewport.width,
                height: Math.min(
                  viewport.height,
                  Math.floor(request.screenshot.maxHeightPx),
                ),
              },
            }),
            signal,
          );
          signal?.throwIfAborted();
          return { ...result, screenshot: diagnosticImage(image) };
        }
        return result;
      } catch (error) {
        return pageCaptureFailure(error, signal);
      } finally {
        await release();
      }
    },
  };
}

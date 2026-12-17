import { LocalAgentCaptureImageSchema } from '@repo/api-contracts/local-ai/helper';
import { BrowserImageSchema } from '@repo/api-contracts';
import {
  normalizeBrowserUrl,
  type BrowserCaptureFailure,
  type BrowserCaptureRequest,
  type BrowserCaptureResult,
  type BrowserHost,
  type ExternalBrowserHost,
} from '@repo/product/platform';
import {
  assertCapturePixelBudget,
  CaptureLimitError,
  CaptureRootNotFoundError,
  CaptureTimeoutError,
  capturePage,
  DEFAULT_CAPTURE_LIMITS,
  type CaptureHost,
  type CaptureResult,
} from '@repo/web-capture';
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

/** Why native refused to open a capture session; anything unlisted is a failed capture. */
const OPEN_FAILURES: Readonly<Record<string, keyof typeof CAPTURE_MESSAGES>> = {
  'capture-session-limit': 'busy',
  'capture-session-unsupported': 'unavailable',
  'invalid-viewport': 'limit',
  // The page did not finish loading within the session's load deadline.
  'navigation-failed:timeout': 'capture-timeout',
};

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
  if (error instanceof CaptureLimitError) return captureFailure('limit');
  if (hasCause(error, CaptureTooLargeError))
    return captureFailure('capture-too-large');
  return captureFailure('capture-failed');
}

/** Let native work settle late after cancellation; its hidden session is released immediately. */
function untilCaptureAborted<T>(
  work: Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (!signal) return work;
  if (signal.aborted) {
    void work.catch(() => undefined);
    return Promise.reject(signal.reason);
  }
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    void work
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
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

/** Hidden page captures over native capture sessions; IPC stays in the composition root. */
export function createNativeBrowserHost(
  invoke: NativeInvoke,
  openExternal: (url: string) => Promise<void> = async () => {
    throw new Error('System browser unavailable.');
  },
  options: NativeBrowserHostOptions = {},
): BrowserHost {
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
    let sessionId: unknown;
    try {
      sessionId = await invoke('capture_session_open', {
        url,
        ...viewport,
        ...(pageScript === undefined ? {} : { pageScript }),
      });
    } catch (cause) {
      free();
      return captureFailure(
        (typeof cause === 'string' && OPEN_FAILURES[cause]) || 'capture-failed',
      );
    }
    let closing: Promise<void> | undefined;
    const close = () =>
      (closing ??= (async () => {
        // Idempotent natively; a failed close leaves the session to its idle timeout.
        await invoke('capture_session_close', { sessionId }).catch(
          () => undefined,
        );
        free();
      })());
    if (typeof sessionId !== 'string') {
      free();
      return captureFailure('capture-failed');
    }
    // A load cannot be stopped natively once it began; a capture cancelled meanwhile closes it.
    if (signal?.aborted) {
      await close();
      return captureFailure('cancelled');
    }
    return { ok: true, sessionId, viewport, release: close };
  };
  return {
    ...(options.externalBrowsers
      ? { externalBrowsers: options.externalBrowsers }
      : {}),
    async openExternal(url) {
      await openExternal(normalizeBrowserUrl(url));
    },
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
      const opened = await openSession(url, viewport, signal, pageScript);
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

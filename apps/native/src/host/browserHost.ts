import { LocalAgentCaptureImageSchema } from '@repo/api-contracts/local-ai/helper';
import {
  BrowserImageSchema,
  BrowserImportViewSchema,
  BrowserScreenshotOptionsSchema,
  type BrowserImportView,
} from '@repo/api-contracts';
import {
  normalizeBrowserUrl,
  type BrowserCaptureFailure,
  type BrowserCaptureRequest,
  type BrowserCaptureResult,
  type BrowserPickerAction,
  type BrowserHost,
  type ExternalBrowserHost,
  type BrowserPrepareRequest,
  type BrowserState,
  type BrowserViewRect,
  type PreparedBrowserCapture,
} from '@repo/product/platform';
import {
  assertCapturePixelBudget,
  CaptureLimitError,
  CaptureRootNotFoundError,
  CaptureTimeoutError,
  capturePage,
  DEFAULT_CAPTURE_LIMITS,
  preparePageCapture,
  type CaptureHost,
  type CaptureResult,
} from '@repo/web-capture';
import {
  fitPickedPath,
  MAX_PICKED_PATH,
  type PickedElement,
} from '@repo/web-capture/bridge/protocol';
import { createAppFontNormalizer } from './fontNormalizerHost';
import { performImportViewAction } from './browserImportView';
import {
  CaptureTooLargeError,
  createWebViewCaptureHost,
} from '@repo/web-capture/hosts/webview';

type NativeInvoke = (
  command: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;
type ChannelFactory = (receive: (value: unknown) => void) => unknown;

function invalidEvent(): Error {
  return new Error('Invalid native browser event.');
}

/** The state native reports; the adapter owns `selection` itself. */
type BrowserWireState = Omit<BrowserState, 'selection'>;

const MAX_PICKED_TEXT = 512;

function documentId(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    throw invalidEvent();
  return value as number;
}

/** The page writes these strings, so a long one is clipped, never fatal. */
function pickedText(value: unknown): string {
  if (typeof value !== 'string') throw invalidEvent();
  return value.length > MAX_PICKED_TEXT
    ? value.slice(0, MAX_PICKED_TEXT)
    : value;
}

/**
 * A structural path is a selector: clipped mid-part, `div:nth-of-type(3)` would become `div`
 * and name another element, so a long one loses whole leading parts instead.
 */
function pickedPath(value: unknown): string {
  if (typeof value !== 'string') throw invalidEvent();
  return value.length > MAX_PICKED_PATH
    ? fitPickedPath(value.split(' > '), MAX_PICKED_PATH)
    : value;
}

function pickedElement(value: unknown): PickedElement | null {
  if (value === null) return null;
  if (!value || typeof value !== 'object') throw invalidEvent();
  const picked = value as Record<string, unknown>;
  const rect = picked.rect as Record<string, unknown> | null | undefined;
  if (!rect || typeof rect !== 'object') throw invalidEvent();
  const { x, y, width, height } = rect;
  if (
    ![x, y, width, height].every(
      (n) => typeof n === 'number' && Number.isFinite(n),
    )
  )
    throw invalidEvent();
  return {
    name: pickedText(picked.name),
    tag: pickedText(picked.tag),
    path: pickedPath(picked.path),
    rect: {
      x: x as number,
      y: y as number,
      width: width as number,
      height: height as number,
    },
  };
}

function pickerAction(value: unknown): BrowserPickerAction {
  if (value !== 'insert' && value !== 'copy') throw invalidEvent();
  return value;
}

const CAPTURE_MESSAGES = {
  'capture-timeout': 'The page took too long to capture.',
  'capture-too-large': 'This page is too large to capture.',
  'capture-failed': 'This page could not be captured.',
  'root-not-found': "This element isn't on a fresh load of the page.",
  limit: 'This page exceeds the capture limits.',
  unavailable: 'Page capture is not available.',
  busy: 'Another capture is still running. Try again when it finishes.',
  cancelled: 'The capture was cancelled.',
  expired: 'The prepared page is no longer open.',
} as const;

function captureFailure(
  error: keyof typeof CAPTURE_MESSAGES,
): BrowserCaptureFailure {
  return { ok: false, error, message: CAPTURE_MESSAGES[error] };
}

function importViewFailure(message: string): BrowserCaptureFailure {
  return { ok: false, error: 'capture-failed', message };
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

/** Native's answer for a call to a session that has closed (`capture_session.rs`). */
const SESSION_CLOSED = 'capture-session-closed';

function sessionClosed(error: unknown): boolean {
  for (let at = error, depth = 0; at && depth < 8; depth++) {
    if (
      at === SESSION_CLOSED ||
      (at instanceof Error && at.message === SESSION_CLOSED)
    )
      return true;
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

function browserState(value: unknown): BrowserWireState {
  if (!value || typeof value !== 'object') throw invalidEvent();
  const state = value as Record<string, unknown>;
  if (
    !(state.url === null || typeof state.url === 'string') ||
    typeof state.title !== 'string' ||
    !(
      state.previewTitle === undefined || typeof state.previewTitle === 'string'
    ) ||
    typeof state.loading !== 'boolean' ||
    typeof state.canGoBack !== 'boolean' ||
    typeof state.canGoForward !== 'boolean' ||
    !(state.error === null || typeof state.error === 'string') ||
    !(state.errorUrl === null || typeof state.errorUrl === 'string') ||
    !(state.notice === null || typeof state.notice === 'string') ||
    typeof state.focused !== 'boolean' ||
    typeof state.profilePersistent !== 'boolean' ||
    typeof state.picking !== 'boolean'
  )
    throw invalidEvent();
  return {
    url: state.url === null ? null : normalizeBrowserUrl(state.url),
    title: state.title,
    ...(typeof state.previewTitle === 'string'
      ? { previewTitle: state.previewTitle }
      : {}),
    loading: state.loading,
    canGoBack: state.canGoBack,
    canGoForward: state.canGoForward,
    error: state.error,
    errorUrl:
      state.errorUrl === null ? null : normalizeBrowserUrl(state.errorUrl),
    notice: state.notice,
    focused: state.focused,
    profilePersistent: state.profilePersistent,
    documentId: documentId(state.documentId),
    picking: state.picking,
  };
}

function browserBounds(rect: BrowserViewRect): BrowserViewRect {
  if (
    ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ||
    rect.width < 0 ||
    rect.height < 0 ||
    (rect.bottomCornerRadius !== undefined &&
      !(
        Number.isFinite(rect.bottomCornerRadius) && rect.bottomCornerRadius >= 0
      ))
  )
    throw new Error('Invalid browser view bounds.');
  return rect;
}

function browserPageZoom(value: number): number {
  if (!Number.isFinite(value) || value <= 0 || value > 1)
    throw new Error('Invalid browser page zoom.');
  return value;
}

export interface NativeBrowserHostOptions {
  readonly externalBrowsers?: ExternalBrowserHost;
  /** Font normalization for page captures; defaults to a Web Worker running the wasm. */
  readonly normalizeFont?: CaptureHost['normalizeFont'];
}

/** The limits every browser capture runs under, for the pipeline and its host alike. */
const CAPTURE_LIMITS = DEFAULT_CAPTURE_LIMITS;

/**
 * How often a prepared page is touched while it is held. Native closes a session after 60 s
 * without a call (`SessionConfig::idle`); a prepared page lives as long as its owner keeps it.
 */
const PREPARED_KEEP_ALIVE_MS = 30_000;

function capturedResult({
  layerTree,
  warnings,
}: CaptureResult): BrowserCaptureResult {
  return { ok: true, layerTree, warnings };
}

/** Browser IPC stays in the composition root; native owns the untrusted guest. */
export function createNativeBrowserHost(
  invoke: NativeInvoke,
  channel: ChannelFactory,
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
    isolatedImport = false,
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
        ...(isolatedImport ? { isolatedImport } : {}),
      });
    } catch (cause) {
      free();
      if (cause === 'navigation-failed:redirect')
        return importViewFailure(
          'The local preview redirected to a different site.',
        );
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
    maxCaptureSessions: MAX_CAPTURE_SESSIONS,
    async captureImportView(view: BrowserImportView, signal?: AbortSignal) {
      const checked = BrowserImportViewSchema.safeParse(view);
      if (!checked.success)
        return importViewFailure(
          'The local preview or its view instructions are invalid.',
        );
      const { url, viewport: size, area, steps = [], expect } = checked.data;
      const opened = await openSession(
        url,
        { ...(size ?? { width: 1440, height: 900 }), pixelRatio: 1 },
        signal,
        true,
      );
      if (!opened.ok) return opened;
      const { sessionId, viewport, release } = opened;
      const host = captureHost(sessionId);
      const deadline = Date.now() + CAPTURE_LIMITS.maxEvaluateMs;
      const origin = new URL(url).origin;
      const fullHeight = area === 'page';
      const run = async (
        step: Parameters<typeof performImportViewAction>[0]['step'],
        timeoutMs: number,
      ) => {
        signal?.throwIfAborted();
        return untilCaptureAborted(
          host.evaluate(performImportViewAction, {
            origin,
            timeoutMs,
            viewportOnly: !fullHeight,
            step,
          }),
          signal,
        );
      };
      try {
        for (const [index, step] of steps.entries()) {
          const remaining = deadline - Date.now();
          if (remaining <= 0) return captureFailure('capture-timeout');
          const status = await run(step, remaining);
          if (typeof status === 'string')
            return importViewFailure(
              `Could not ${step.action} the element in step ${index + 1} (${status}).`,
            );
        }
        const expectation = { action: 'expect', ...expect } as const;
        const ready = await run(
          expectation,
          Math.max(0, deadline - Date.now()),
        );
        if (typeof ready === 'string')
          return importViewFailure(
            `The expected view did not appear (${ready}).`,
          );
        const result = await untilCaptureAborted(
          capturePage(
            {
              ...host,
              captureVisualRegion: async () => null,
              createVisualRegionSession: () => ({
                capture: async () => null,
                dispose: async () => {},
              }),
            },
            {
              viewport: { ...viewport, fullHeight },
              limits: CAPTURE_LIMITS,
              ...(signal ? { signal } : {}),
            },
          ),
          signal,
        );
        // A navigation or state change during extraction can otherwise return
        // a structurally valid frame for a different view.
        const final = await run(expectation, 0);
        if (
          typeof final === 'string' ||
          final.href !== ready.href ||
          final.timeOrigin !== ready.timeOrigin
        )
          return importViewFailure('The expected view changed during capture.');
        return capturedResult(result);
      } catch (error) {
        return pageCaptureFailure(error, signal);
      } finally {
        await release();
      }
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
    // A fresh hidden load of the page, never the visible session: the user's scroll, state and
    // open overlays stay out of the capture, and the guest is never restyled under them.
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
                : request.rootPath
                ? {
                    root: {
                      path: request.rootPath,
                      ...(request.rootTag !== undefined
                        ? { tag: request.rootTag }
                        : {}),
                    },
                  }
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
    // The same fresh hidden load, prepared once and kept for element after element.
    async prepareCapture(request: BrowserPrepareRequest) {
      const { signal } = request;
      const opened = await openSession(request.url, request.viewport, signal);
      if (!opened.ok) return opened;
      const { sessionId, viewport, release } = opened;
      let page: Awaited<ReturnType<typeof preparePageCapture>>;
      try {
        page = await preparePageCapture(captureHost(sessionId), {
          viewport: { ...viewport, fullHeight: true },
          limits: CAPTURE_LIMITS,
          probeControls: false,
          ...(signal ? { signal } : {}),
        });
      } catch (error) {
        await release();
        return pageCaptureFailure(error, signal);
      }
      // Cancelled as preparation finished: nobody holds the page, so it is let go.
      if (signal?.aborted) {
        await release();
        return captureFailure('cancelled');
      }
      /** The owner closed the page, or it is gone. */
      let closed = false;
      /** The page went away on its own: its session closed, or stopped answering. */
      let gone = false;
      // Calls run one at a time — the owner's element captures and the keep-alive alike — so a
      // keep-alive never lands in the middle of a capture's sequence of page calls.
      let calls: Promise<unknown> = Promise.resolve();
      const serially = <T>(work: () => Promise<T>): Promise<T> => {
        const run = calls.then(work);
        calls = run.catch(() => undefined);
        return run;
      };
      const close = async () => {
        if (closed) return;
        closed = true;
        clearInterval(keepAlive);
        await release();
      };
      const expire = async () => {
        if (!closed) gone = true;
        await close();
      };
      // Held pages stay open: native would close an idle session after 60 s. A keep-alive that
      // fails means the page can no longer be captured from — its session closed, its web
      // process ended, or it stopped answering — so the page is let go, and every later call
      // answers `expired`.
      const keepAlive = setInterval(() => {
        void serially(async () => {
          if (closed) return;
          try {
            await invoke('capture_session_evaluate', {
              sessionId,
              source: '() => null',
              argJson: 'null',
              timeoutMs: CAPTURE_LIMITS.maxEvaluateMs,
            });
          } catch {
            await expire();
          }
        });
      }, PREPARED_KEEP_ALIVE_MS);
      const prepared: PreparedBrowserCapture = {
        captureRoot(root, options = {}) {
          return serially(async () => {
            if (closed) return captureFailure('expired');
            try {
              return capturedResult(
                await page.captureRoot(
                  {
                    path: root.path,
                    ...(root.tag !== undefined ? { tag: root.tag } : {}),
                  },
                  options.signal ? { signal: options.signal } : {},
                ),
              );
            } catch (error) {
              // The owner closed the page under this capture: it was cancelled, not lost.
              if (closed && !gone) return captureFailure('cancelled');
              if (sessionClosed(error)) {
                await expire();
                return captureFailure('expired');
              }
              return pageCaptureFailure(error, options.signal);
            }
          });
        },
        close,
      };
      return { ok: true, prepared };
    },
    create({
      id,
      initialUrl = null,
      initialHtml,
      onOpenUrl,
      onFocusAddress,
      onNewTab,
      onCloseTab,
      onSelectTab,
      onCommandModifier,
    }) {
      let state: BrowserState = {
        url: null,
        title: '',
        loading: false,
        canGoBack: false,
        canGoForward: false,
        error: null,
        errorUrl: null,
        notice: null,
        focused: false,
        profilePersistent: false,
        documentId: 0,
        picking: false,
        selection: null,
      };
      const listeners = new Set<() => void>();
      const actionListeners = new Set<(action: BrowserPickerAction) => void>();
      const captureLifetime = new AbortController();
      let captures: Promise<unknown> = Promise.resolve();
      let closed = false;
      let created = false;
      let creationFailed = false;
      let closing: Promise<void> | undefined;
      const publish = (next: BrowserState) => {
        if (JSON.stringify(state) === JSON.stringify(next)) return;
        state = { ...next };
        for (const listener of listeners) listener();
      };
      const report = (cause: unknown, errorUrl: string | null = null) =>
        publish({
          ...state,
          error: cause instanceof Error ? cause.message : String(cause),
          errorUrl,
          loading: false,
        });
      const onEvent = channel((value) => {
        if (closed || creationFailed) return;
        try {
          if (!value || typeof value !== 'object') throw invalidEvent();
          const event = value as Record<string, unknown>;
          if (event.type === 'state') {
            const next = browserState(event.state);
            publish({
              ...next,
              // A picked element belongs to the document it was picked in.
              selection:
                next.documentId === state.documentId ? state.selection : null,
            });
          } else if (event.type === 'selection') {
            const id = documentId(event.documentId);
            const selection = pickedElement(event.selection);
            if (id === state.documentId) publish({ ...state, selection });
          } else if (event.type === 'action') {
            const id = documentId(event.documentId);
            const action = pickerAction(event.action);
            // A press in a document that has since been replaced acts on nothing.
            if (id === state.documentId)
              for (const listener of [...actionListeners]) listener(action);
          } else if (event.type === 'open-url' && typeof event.url === 'string')
            onOpenUrl?.(normalizeBrowserUrl(event.url));
          else if (event.type === 'focus-address') onFocusAddress?.();
          else if (event.type === 'new-tab') onNewTab?.();
          else if (event.type === 'close-tab') onCloseTab?.();
          else if (
            event.type === 'select-tab' &&
            typeof event.number === 'number' &&
            Number.isInteger(event.number) &&
            event.number >= 1 &&
            event.number <= 9
          )
            onSelectTab?.(event.number);
          else if (
            event.type === 'command-modifier' &&
            typeof event.pressed === 'boolean'
          )
            onCommandModifier?.(event.pressed);
          else throw invalidEvent();
        } catch {
          report(invalidEvent());
        }
      });
      let creationUrl: string | null = null;
      const readiness = (async () => {
        if (initialHtml && initialUrl !== null)
          throw new Error('Choose either a web address or a frame preview.');
        creationUrl =
          initialUrl === null ? null : normalizeBrowserUrl(initialUrl);
        await invoke('browser_create', {
          id,
          initialUrl: creationUrl,
          ...(initialHtml ? { initialHtml } : {}),
          onEvent,
        });
      })().then(
        () => {
          created = true;
        },
        (cause: unknown) => {
          creationFailed = true;
          if (!closed) report(cause, creationUrl);
          throw cause;
        },
      );
      let pending = readiness.catch(() => undefined);
      const command = (
        name: string,
        args: Record<string, unknown> | (() => Record<string, unknown>) = {},
      ) => {
        let sent: Record<string, unknown> | undefined;
        pending = pending
          .then(async () => {
            if (!closed && created) {
              sent = typeof args === 'function' ? args() : args;
              await invoke(name, { id, ...sent });
            }
          })
          .catch((cause: unknown) => {
            if (!closed)
              report(cause, typeof sent?.url === 'string' ? sent.url : null);
          });
        return pending;
      };
      return {
        readiness,
        getSnapshot: () => state,
        subscribe(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        navigate: (url) =>
          command('browser_navigate', () => ({
            url: normalizeBrowserUrl(url),
          })),
        async screenshot(options = {}, signal) {
          const parsed = BrowserScreenshotOptionsSchema.parse(options);
          const bounded = AbortSignal.any([
            AbortSignal.timeout(20_000),
            captureLifetime.signal,
            ...(signal ? [signal] : []),
          ]);
          const until = async <T>(work: Promise<T>): Promise<T> => {
            bounded.throwIfAborted();
            return new Promise<T>((resolve, reject) => {
              const abort = () =>
                reject(
                  new Error('screenshot-cancelled: browser capture ended'),
                );
              bounded.addEventListener('abort', abort, { once: true });
              void work
                .then(resolve, reject)
                .finally(() => bounded.removeEventListener('abort', abort));
            });
          };
          const work = captures.then(async () => {
            await until(readiness);
            if (closed) throw new Error('unknown-view: browser tab was closed');
            // Native moves hidden guests to an offscreen surface for this exact document capture.
            await until(pending);
            const before = state;
            bounded.throwIfAborted();
            const captureId = crypto.randomUUID();
            const operation = invoke('browser_screenshot', {
              id,
              captureId,
              options: parsed,
            });
            const cancel = () => {
              void invoke('browser_cancel_screenshot', { id, captureId }).catch(
                () => undefined,
              );
            };
            bounded.addEventListener('abort', cancel, { once: true });
            let value: unknown;
            try {
              // Native settles only after restoring the pane, including cancellation.
              value = await operation;
            } finally {
              bounded.removeEventListener('abort', cancel);
            }
            if (bounded.aborted)
              throw new Error('screenshot-cancelled: browser capture ended');
            if (closed) throw new Error('unknown-view: browser tab was closed');
            if (
              before.documentId !== state.documentId ||
              before.url !== state.url
            )
              throw new Error(
                'page-changed: capture the tab again after navigation',
              );
            const mediaType =
              typeof value === 'string' &&
              value.startsWith('data:image/png;base64,')
                ? 'image/png'
                : typeof value === 'string' &&
                    value.startsWith('data:image/jpeg;base64,')
                  ? 'image/jpeg'
                  : null;
            if (!mediaType || typeof value !== 'string')
              throw new Error(
                'screenshot-failed: browser did not return an image',
              );
            const base64 = value.slice(`data:${mediaType};base64,`.length);
            const image = BrowserImageSchema.safeParse({ mediaType, base64 });
            if (!image.success)
              throw new Error(
                'screenshot-failed: browser returned an invalid or oversized image',
              );
            return image.data;
          });
          captures = work.catch(() => undefined);
          return work;
        },
        back: () => command('browser_back'),
        forward: () => command('browser_forward'),
        reload: () => command('browser_reload'),
        stop: () => command('browser_stop'),
        focus: () => command('browser_focus'),
        updateView: (rect, visible, occlusions = []) => {
          const { contentScale: pageZoom, ...bounds } = rect;
          return command('browser_update_view', () => ({
            rect: browserBounds(bounds),
            ...(pageZoom === undefined
              ? {}
              : { pageZoom: browserPageZoom(pageZoom) }),
            visible,
            occlusions: occlusions.map((clip) => {
              browserBounds(clip);
              if (!Number.isFinite(clip.radius) || clip.radius < 0)
                throw new Error('Invalid browser occlusion radius.');
              if (
                clip.color?.some(
                  (value) => !Number.isFinite(value) || value < 0 || value > 1,
                )
              )
                throw new Error('Invalid browser backdrop color.');
              return { ...clip };
            }),
          }));
        },
        setPicking: (on) => command('browser_set_picking', { on }),
        clearSelection: () => command('browser_clear_selection'),
        elementAt: async (x, y) => {
          await pending;
          if (closed || !created) return null;
          const answer = await invoke('browser_element_at', { id, x, y });
          if (typeof answer !== 'string') throw invalidEvent();
          return pickedElement(JSON.parse(answer));
        },
        // A background hint, not a user command: a failure must not read as a
        // page error. Native drops stale pill presses on its own anyway.
        setPickerBusy: (busy) => {
          pending = pending.then(async () => {
            if (closed || !created) return;
            try {
              await invoke('browser_set_picker_busy', { id, busy });
            } catch (cause) {
              if (import.meta.env.DEV)
                console.warn('Could not mark the picker busy.', cause);
            }
          });
          return pending;
        },
        onAction(listener) {
          actionListeners.add(listener);
          return () => {
            actionListeners.delete(listener);
          };
        },
        close() {
          if (closing) return closing;
          closed = true;
          captureLifetime.abort(
            new Error('unknown-view: browser tab was closed'),
          );
          listeners.clear();
          actionListeners.clear();
          closing = pending
            .then(async () => {
              if (created) await invoke('browser_close', { id });
            })
            .catch((cause: unknown) => {
              report(cause);
              closing = undefined;
              throw cause;
            });
          return closing;
        },
      };
    },
  };
}

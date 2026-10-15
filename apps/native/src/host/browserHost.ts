import {
  normalizeBrowserUrl,
  type BrowserCaptureRequest,
  type BrowserCaptureResult,
  type BrowserPickerAction,
  type BrowserHost,
  type BrowserState,
  type BrowserViewRect,
} from '@repo/product/platform';
import {
  assertCapturePixelBudget,
  CaptureLimitError,
  CaptureRootNotFoundError,
  CaptureTimeoutError,
  capturePage,
  DEFAULT_CAPTURE_LIMITS,
  type CaptureHost,
} from '@repo/web-capture';
import {
  fitPickedPath,
  MAX_PICKED_PATH,
  type PickedElement,
} from '@repo/web-capture/bridge/protocol';
import { createAppFontNormalizer } from './fontNormalizerHost';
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
} as const;

function captureFailure(
  error: keyof typeof CAPTURE_MESSAGES,
): BrowserCaptureResult & { ok: false } {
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

function hasCause(error: unknown, type: abstract new (...args: never[]) => Error) {
  for (let at = error, depth = 0; at && depth < 8; depth++) {
    if (at instanceof type) return true;
    at = (at as { cause?: unknown }).cause;
  }
  return false;
}

/** A `capturePage` rejection as the product's failure vocabulary. */
function pageCaptureFailure(error: unknown): BrowserCaptureResult {
  if (error instanceof CaptureRootNotFoundError)
    return captureFailure('root-not-found');
  if (error instanceof CaptureTimeoutError)
    return captureFailure('capture-timeout');
  if (error instanceof CaptureLimitError) return captureFailure('limit');
  if (hasCause(error, CaptureTooLargeError))
    return captureFailure('capture-too-large');
  return captureFailure('capture-failed');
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
      !(Number.isFinite(rect.bottomCornerRadius) &&
        rect.bottomCornerRadius >= 0))
  )
    throw new Error('Invalid browser view bounds.');
  return rect;
}

export interface NativeBrowserHostOptions {
  /** Font normalization for page captures; defaults to a Web Worker running the wasm. */
  readonly normalizeFont?: CaptureHost['normalizeFont'];
}

/** The limits every browser capture runs under, for the pipeline and its host alike. */
const CAPTURE_LIMITS = DEFAULT_CAPTURE_LIMITS;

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
  return {
    async openExternal(url) {
      await openExternal(normalizeBrowserUrl(url));
    },
    // A fresh hidden load of the page, never the visible session: the user's scroll, state and
    // open overlays stay out of the capture, and the guest is never restyled under them.
    async capturePage(request: BrowserCaptureRequest) {
      let url: string;
      const viewport = {
        width: Math.round(request.viewport.width),
        height: Math.round(request.viewport.height),
        pixelRatio: request.viewport.pixelRatio,
      };
      try {
        url = normalizeBrowserUrl(request.url);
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
      if (activeCaptures >= MAX_CAPTURE_SESSIONS) return captureFailure('busy');
      activeCaptures++;
      try {
        let sessionId: unknown;
        try {
          sessionId = await invoke('capture_session_open', { url, ...viewport });
        } catch (cause) {
          return captureFailure(
            (typeof cause === 'string' && OPEN_FAILURES[cause]) ||
              'capture-failed',
          );
        }
        if (typeof sessionId !== 'string') return captureFailure('capture-failed');
        try {
          const { layerTree, warnings } = await capturePage(
            createWebViewCaptureHost(invoke, sessionId, normalizeFont, {
              limits: CAPTURE_LIMITS,
            }),
            {
              viewport: { ...viewport, fullHeight: true },
              limits: CAPTURE_LIMITS,
              ...(request.rootPath
                ? {
                    root: {
                      path: request.rootPath,
                      ...(request.rootTag !== undefined
                        ? { tag: request.rootTag }
                        : {}),
                    },
                  }
                : {}),
            },
          );
          return { ok: true, layerTree, warnings };
        } catch (error) {
          return pageCaptureFailure(error);
        } finally {
          // Idempotent natively; a failed close leaves the session to its idle timeout.
          await invoke('capture_session_close', { sessionId }).catch(
            () => undefined,
          );
        }
      } finally {
        activeCaptures--;
      }
    },
    create({ id, initialUrl = null, initialHtml, onOpenUrl, onFocusAddress }) {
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
        back: () => command('browser_back'),
        forward: () => command('browser_forward'),
        reload: () => command('browser_reload'),
        stop: () => command('browser_stop'),
        focus: () => command('browser_focus'),
        updateView: (rect, visible) => {
          const bounds = { ...rect };
          return command('browser_update_view', () => ({
            rect: browserBounds(bounds),
            visible,
          }));
        },
        setPicking: (on) => command('browser_set_picking', { on }),
        clearSelection: () => command('browser_clear_selection'),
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
          listeners.clear();
          actionListeners.clear();
          closing = pending
            .then(async () => {
              if (created) await invoke('browser_close', { id });
            })
            .catch((cause: unknown) => report(cause));
          return closing;
        },
      };
    },
  };
}

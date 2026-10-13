import {
  normalizeBrowserUrl,
  type BrowserHost,
  type BrowserState,
  type BrowserViewRect,
} from '@repo/product/platform';

type NativeInvoke = (
  command: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;
type ChannelFactory = (receive: (value: unknown) => void) => unknown;

function invalidEvent(): Error {
  return new Error('Invalid native browser event.');
}

function browserState(value: unknown): BrowserState {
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
    typeof state.profilePersistent !== 'boolean'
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

/** Browser IPC stays in the composition root; native owns the untrusted guest. */
export function createNativeBrowserHost(
  invoke: NativeInvoke,
  channel: ChannelFactory,
  openExternal: (url: string) => Promise<void> = async () => {
    throw new Error('System browser unavailable.');
  },
): BrowserHost {
  return {
    async openExternal(url) {
      await openExternal(normalizeBrowserUrl(url));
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
      };
      const listeners = new Set<() => void>();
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
          if (event.type === 'state') publish(browserState(event.state));
          else if (event.type === 'open-url' && typeof event.url === 'string')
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
        close() {
          if (closing) return closing;
          closed = true;
          listeners.clear();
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

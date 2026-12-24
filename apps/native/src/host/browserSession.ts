import {
  normalizeBrowserUrl,
  type BrowserSession,
  type BrowserSessionOptions,
  type BrowserState,
  type BrowserViewFrame,
  type BrowserViewRect,
} from '@repo/product/platform';

type NativeInvoke = (
  command: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;
export type BrowserChannelFactory = (
  receive: (value: unknown) => void,
) => unknown;

const EMPTY_STATE: BrowserState = {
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

function invalidEvent(): Error {
  return new Error('Invalid native browser event.');
}

function browserState(value: unknown): BrowserState {
  if (!value || typeof value !== 'object') throw invalidEvent();
  const state = value as Record<string, unknown>;
  if (
    !(state.url === null || typeof state.url === 'string') ||
    typeof state.title !== 'string' ||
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

function browserBounds<Rect extends BrowserViewRect>(rect: Rect): Rect {
  if (
    ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ||
    rect.width < 0 ||
    rect.height < 0
  )
    throw new Error('Invalid browser view bounds.');
  return rect;
}

function browserFrame(frame: BrowserViewFrame): BrowserViewFrame {
  if (
    frame.bottomCorners?.some((radius) => !(radius >= 0 && radius < Infinity))
  )
    throw new Error('Invalid browser view corners.');
  return browserBounds({ ...frame });
}

/** One guest page over the native commands; native owns the untrusted view. */
export function createNativeBrowserSession(
  invoke: NativeInvoke,
  channel: BrowserChannelFactory,
  {
    id,
    onOpenUrl,
    onFocusAddress,
    onNewTab,
    onCloseTab,
  }: BrowserSessionOptions,
): BrowserSession {
  let state = EMPTY_STATE;
  const listeners = new Set<() => void>();
  let closed = false;
  let creation: 'pending' | 'done' | 'failed' = 'pending';
  let closing: Promise<void> | undefined;
  const publish = (next: BrowserState) => {
    if (JSON.stringify(state) === JSON.stringify(next)) return;
    state = next;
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
    // A page that never started has nothing to report but why.
    if (closed || creation === 'failed') return;
    try {
      if (!value || typeof value !== 'object') throw invalidEvent();
      const event = value as Record<string, unknown>;
      if (event.type === 'state') publish(browserState(event.state));
      else if (event.type === 'open-url' && typeof event.url === 'string')
        onOpenUrl?.(normalizeBrowserUrl(event.url));
      else if (event.type === 'focus-address') onFocusAddress?.();
      else if (event.type === 'new-tab') onNewTab?.();
      else if (event.type === 'close-tab') onCloseTab?.();
      else throw invalidEvent();
    } catch {
      report(invalidEvent());
    }
  });
  const readiness = invoke('browser_create', {
    id,
    initialUrl: null,
    onEvent,
  }).then(
    () => {
      creation = 'done';
    },
    (cause: unknown) => {
      creation = 'failed';
      if (!closed) report(cause);
      throw cause;
    },
  );
  // Commands run one at a time, in the order they were asked for.
  let pending = readiness.catch(() => undefined);
  const command = (
    name: string,
    args: () => Record<string, unknown> = () => ({}),
  ) => {
    let sent: Record<string, unknown> | undefined;
    pending = pending
      .then(async () => {
        if (closed || creation !== 'done') return;
        sent = args();
        await invoke(name, { id, ...sent });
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
      command('browser_navigate', () => ({ url: normalizeBrowserUrl(url) })),
    back: () => command('browser_back'),
    forward: () => command('browser_forward'),
    reload: () => command('browser_reload'),
    stop: () => command('browser_stop'),
    focus: () => command('browser_focus'),
    updateView: (frame, visible, occlusions = []) =>
      command('browser_update_view', () => ({
        rect: browserFrame(frame),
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
      })),
    close() {
      if (closing) return closing;
      closed = true;
      listeners.clear();
      closing = pending
        .then(async () => {
          if (creation === 'done') await invoke('browser_close', { id });
        })
        .catch((cause: unknown) => {
          report(cause);
          closing = undefined;
          throw cause;
        });
      return closing;
    },
  };
}

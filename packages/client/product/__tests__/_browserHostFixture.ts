import { vi } from 'vitest';
import {
  getClientHost,
  type BrowserSession,
  type BrowserSessionOptions,
  type BrowserState,
} from '@/platform';

const EMPTY: BrowserState = {
  url: null,
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  error: null,
  errorUrl: null,
  notice: null,
  focused: false,
  profilePersistent: true,
};

/** A page that loads at once: only what crosses the platform boundary is faked. */
export function fakeBrowserSession(options: BrowserSessionOptions) {
  let state = EMPTY;
  const listeners = new Set<() => void>();
  const publish = (next: Partial<BrowserState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  const session = {
    readiness: Promise.resolve(),
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    navigate: vi.fn(async (url: string) =>
      publish({ url, title: `Page at ${new URL(url).host}`, error: null }),
    ),
    back: vi.fn(async () => {}),
    forward: vi.fn(async () => {}),
    reload: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    focus: vi.fn(async () => {}),
    updateView: vi.fn<BrowserSession['updateView']>(async () => {}),
    close: vi.fn(async () => {}),
  } satisfies BrowserSession;
  return { options, publish, session };
}

/** Gives the installed test host a browser; answers every page it opened. */
export function installBrowserHost() {
  const client = getClientHost();
  const previous = client.browser;
  const pages: ReturnType<typeof fakeBrowserSession>[] = [];
  const openExternal = vi.fn(async () => {});
  client.browser = {
    openExternal,
    createSession(options) {
      const page = fakeBrowserSession(options);
      pages.push(page);
      return page.session;
    },
  };
  return {
    pages,
    openExternal,
    restore() {
      client.browser = previous;
    },
  };
}

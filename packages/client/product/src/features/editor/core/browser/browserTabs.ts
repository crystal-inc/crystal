import type { BrowserHost, BrowserSession } from '@/platform';
import type { createEditorSpace } from '../editor-space/editorSpace';

/** A live page open beside the design's page. */
export interface BrowserTab {
  /** Also its session's identity: a tab that starts over is a new tab in the same place. */
  readonly id: string;
  readonly session: BrowserSession;
  /** Where it opened; a tab without one starts empty. */
  readonly url?: string;
  /** Hears when the page hands the keyboard to its address bar. */
  subscribeFocusAddress(listener: () => void): () => void;
}

export interface BrowserTabsSnapshot {
  readonly tabs: readonly BrowserTab[];
  /** The tab on screen; null while the design's own page is. */
  readonly activeId: string | null;
}

export type BrowserTabs = ReturnType<typeof createBrowserTabs>;

const VIEW_ID = 'browser';
const EMPTY: BrowserTabsSnapshot = { tabs: [], activeId: null };

/**
 * The browser tabs beside the design's page, and their live pages. The tab on
 * screen is the editor space's focused view, so the canvas's commands and
 * shortcuts leave it alone; focusing the canvas again (a page picked in the
 * strip) puts the page back in front. A page out of sight stays loaded.
 */
export function createBrowserTabs(
  space: ReturnType<typeof createEditorSpace>,
  getBrowser: () => BrowserHost | undefined,
) {
  let snapshot = EMPTY;
  let releaseView: (() => void) | null = null;
  let documentKey: string | null = null;
  const listeners = new Set<() => void>();
  const publish = (next: Partial<BrowserTabsSnapshot>) => {
    snapshot = { ...snapshot, ...next };
    for (const listener of listeners) listener();
  };

  const leave = () => {
    const release = releaseView;
    releaseView = null;
    release?.();
    if (snapshot.activeId !== null) publish({ activeId: null });
  };
  const show = (id: string) => {
    if (!snapshot.tabs.some((tab) => tab.id === id)) return;
    releaseView ??= space.register({
      descriptor: {
        viewId: VIEW_ID,
        paneId: 'main',
        resource: { kind: 'browser', key: VIEW_ID },
      },
      signal: new AbortController().signal,
      commands: {},
      release: () => {},
      deactivate: leave,
    });
    space.focus(VIEW_ID);
    publish({ activeId: id });
  };
  const showPage = () => {
    if (snapshot.activeId === null) return;
    space.focus('main-canvas', { awaitRegistration: true });
  };

  const create = (url?: string): BrowserTab | null => {
    const browser = getBrowser();
    if (!browser?.createSession) return null;
    const id = crypto.randomUUID();
    const addressListeners = new Set<() => void>();
    return {
      id,
      ...(url === undefined ? {} : { url }),
      session: browser.createSession({
        id,
        // A page out of sight may open another, never bring it forward.
        onOpenUrl: (url) => open({ url, behind: snapshot.activeId !== id }),
        onFocusAddress: () => {
          for (const listener of addressListeners) listener();
        },
        onNewTab: () => open(),
        onCloseTab: () => close(id),
      }),
      subscribeFocusAddress(listener) {
        addressListeners.add(listener);
        return () => {
          addressListeners.delete(listener);
        };
      },
    };
  };
  const end = (tab: BrowserTab) =>
    void tab.session.close().catch((error: unknown) => {
      console.error('[product] a browser page did not close', error);
    });

  /**
   * Opens a tab after the others: a page at `url`, or an empty one to start
   * from. False where this client cannot show a live page inside the app.
   */
  function open({
    url,
    behind = false,
  }: { url?: string; behind?: boolean } = {}): boolean {
    const tab = create(url);
    if (!tab) return false;
    publish({ tabs: [...snapshot.tabs, tab] });
    if (url !== undefined) void tab.session.navigate(url);
    if (!behind) show(tab.id);
    return true;
  }
  /** Closes a tab. The one on screen gives way to its neighbour, then to the page. */
  function close(id: string) {
    const index = snapshot.tabs.findIndex((tab) => tab.id === id);
    const tab = snapshot.tabs[index];
    if (!tab) return;
    const wasActive = snapshot.activeId === id;
    const tabs = snapshot.tabs.filter((other) => other !== tab);
    const next = tabs[index] ?? tabs[index - 1];
    publish({ tabs });
    if (wasActive) {
      if (next) show(next.id);
      else showPage();
    }
    end(tab);
  }

  /** Closes every page; the owner stays usable. */
  function closeAll() {
    const { tabs } = snapshot;
    showPage();
    publish(EMPTY);
    tabs.forEach(end);
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    open,
    show,
    showPage,
    close,
    /** Replaces a tab whose page never started with a fresh one in its place. */
    restart(id: string) {
      const failed = snapshot.tabs.find((tab) => tab.id === id);
      const fresh = failed && create();
      if (!fresh) return;
      const wasActive = snapshot.activeId === id;
      publish({
        tabs: snapshot.tabs.map((tab) => (tab === failed ? fresh : tab)),
      });
      if (wasActive) show(fresh.id);
      end(failed);
    },
    closeAll,
    /** Tabs belong to the file they were opened beside: another one starts without them. */
    enterDocument(key: string) {
      if (documentKey === key) return;
      documentKey = key;
      if (snapshot.tabs.length > 0) closeAll();
    },
  };
}

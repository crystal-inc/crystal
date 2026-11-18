import {
  BrowserExecutionSchema,
  BrowserInputSchema,
  type BrowserInput,
  type BrowserOpenPlacement,
  type BrowserPage,
} from '@repo/api-contracts';
import {
  isPanelSpacePane,
  panelSpacePanePositions,
} from '../editor-space/panelSpacePanes';
import type {
  EditorPane,
  EditorPaneContent,
} from '../workspace/EditorSpaceContext';
import { pageEditorSpaceAnchor } from '../workspace/usePageEditorSpaceAnchor';
import {
  normalizeBrowserUrl,
  type BrowserSession,
  type BrowserHost,
} from '@/platform/BrowserHost';

interface BrowserEditor {
  readonly tabsOwned: boolean;
  getWorkspaceKey(): string | undefined;
  getPanes(): readonly EditorPane[];
  getContents(workspaceKey?: string): readonly EditorPaneContent[];
  getVisibleContents(): readonly EditorPaneContent[];
  getPresentedContent?(): EditorPaneContent | null;
  getAnchor(): string | null;
  getMainAnchor(): string | null;
  getFocusedViewId?(): string | null;
  open(content: EditorPaneContent): void;
  getBrowserOpenTarget(placement?: BrowserOpenPlacement): {
    paneId: string;
    open(content: EditorPaneContent): boolean;
  };
  revealSpaceView(viewId: string): boolean;
  show(paneId: string): void;
  select(viewId: string): void;
}

/** Operates on acquired editor content; the platform captures its existing browser guest. */
export function createBrowserToolExecution(deps: {
  workspaceId: string;
  workspaceKey?: string;
  editor: BrowserEditor;
  create(url: string, viewId: string, paneId: string): EditorPaneContent | null;
  assertAccess(): void;
  captureScreenshot?: BrowserHost['captureScreenshot'];
}) {
  const { editor, workspaceId } = deps;
  const workspaceKey = deps.workspaceKey ?? workspaceId;
  const pagePrefix = pageEditorSpaceAnchor(workspaceKey, '');
  const tabs = () =>
    editor
      .getContents(editor.tabsOwned ? workspaceKey : undefined)
      .filter(
        (tab) =>
          tab.adapter.browser?.workspaceId === workspaceId &&
          !tab.adapter.signal.aborted,
      );
  const paneFor = (tab: EditorPaneContent) =>
    editor.getPanes().find((pane) => pane.tabs.includes(tab));
  const isCurrentPane = (pane: EditorPane) =>
    pane.anchor === null ||
    pane.anchor ===
      (pane.id === 'main' ? editor.getMainAnchor() : editor.getAnchor());
  const page = (tab: EditorPaneContent): BrowserPage => {
    const browser = tab.adapter.browser!;
    const state = browser.getSnapshot();
    const viewId = tab.adapter.descriptor.viewId;
    const pane = paneFor(tab);
    let placement: Pick<BrowserPage, 'spaceId' | 'paneId' | 'position'> = {};
    if (pane?.anchor && isPanelSpacePane(pane.id)) {
      const panes = editor
        .getPanes()
        .filter(
          (peer) => peer.anchor === pane.anchor && isPanelSpacePane(peer.id),
        );
      placement = {
        spaceId: pane.anchor,
        paneId: pane.id,
        position: panelSpacePanePositions(panes.length)[panes.indexOf(pane)],
      };
    }
    const visible = editor.getVisibleContents().includes(tab);
    const selected =
      visible ||
      editor.getPresentedContent?.() === tab ||
      pane?.activeViewId === viewId;
    return {
      viewId: tab.adapter.descriptor.viewId,
      url: state.url,
      title: state.title,
      loading: state.loading,
      selected,
      visible,
      focused: visible && editor.getFocusedViewId?.() === viewId,
      ...placement,
      ...(browser.codeProject ? { codeProject: browser.codeProject } : {}),
    };
  };
  return async (
    raw: BrowserInput,
    operationId: string,
    signal?: AbortSignal,
    presentation: 'foreground' | 'background' = 'foreground',
  ) => {
    const input = BrowserInputSchema.parse(raw);
    const bounded = AbortSignal.any([
      AbortSignal.timeout(25_000),
      ...(signal ? [signal] : []),
    ]);
    let target: EditorPaneContent | null = null;
    const guard = () => {
      bounded.throwIfAborted();
      deps.assertAccess();
      if (target && !tabs().includes(target))
        throw new Error(
          'unknown-view: browser tab no longer belongs to this workspace; use list',
        );
      const anchor = editor.getMainAnchor();
      const owned = editor.tabsOwned
        ? editor.getWorkspaceKey() === workspaceKey
        : anchor?.startsWith(pagePrefix) ||
          tabs().some(
            (tab) => anchor === `browser:${tab.adapter.descriptor.viewId}`,
          );
      if (!owned)
        throw new Error(
          'workspace-unavailable: open this workspace before using browser',
        );
    };
    guard();
    if (input.action === 'list') return { result: { views: tabs().map(page) } };
    if (input.action === 'screenshot_url') {
      if (!deps.captureScreenshot)
        throw new Error(
          'screenshot-unavailable: hidden browser capture is unavailable',
        );
      const url = normalizeBrowserUrl(input.url);
      const screenshot = await deps.captureScreenshot({
        url,
        viewport: {
          ...(input.viewport ?? { width: 1440, height: 900 }),
          pixelRatio: 1,
        },
        signal: bounded,
      });
      guard();
      if (!screenshot.ok)
        throw new Error(`${screenshot.error}: ${screenshot.message}`);
      return BrowserExecutionSchema.parse({
        result: { url, visible: false },
        image: screenshot.image,
      });
    }
    if (
      presentation === 'background' &&
      input.action === 'open' &&
      !input.viewId
    )
      throw new Error(
        'browser-unavailable: a background tab action needs an existing viewId',
      );
    const url =
      input.action === 'open' ? normalizeBrowserUrl(input.url) : undefined;
    // A repeated durable invocation finds its original tab, rather than opening a duplicate.
    const id =
      input.action === 'open' && !input.viewId
        ? `browser:${operationId}`
        : input.viewId!;
    let tab = tabs().find((tab) => tab.adapter.descriptor.viewId === id);
    let created = false;
    if (input.action === 'open' && !input.viewId && !tab) {
      const target = editor.tabsOwned
        ? editor.getBrowserOpenTarget(input.placement)
        : undefined;
      tab = deps.create(url!, id, target?.paneId ?? 'side') ?? undefined;
      if (!tab)
        throw new Error(
          'browser-unavailable: embedded browsing is unavailable on this platform',
        );
      try {
        guard();
        if (target) {
          if (!target.open(tab))
            throw new Error(
              'browser-unavailable: could not open a Browser tab',
            );
        } else editor.open(tab);
      } catch (error) {
        tab.close();
        throw error;
      }
      created = true;
    }
    if (!tab?.adapter.browser)
      throw new Error(
        'unknown-view: browser tab does not exist in this workspace; use list',
      );
    const owned = tab;
    target = owned;
    const browser = owned.adapter.browser!;
    const active = AbortSignal.any([bounded, owned.adapter.signal]);
    const until = <T>(work: Promise<T>) =>
      new Promise<T>((resolve, reject) => {
        active.throwIfAborted();
        const abort = () => reject(active.reason);
        active.addEventListener('abort', abort, { once: true });
        void work
          .then(resolve, reject)
          .finally(() => active.removeEventListener('abort', abort));
      });
    const wait = (ready: () => boolean, maxWaitMs?: number) =>
      new Promise<void>((resolve, reject) => {
        let stop = () => {};
        let timer: ReturnType<typeof setTimeout> | undefined;
        const clean = () => {
          stop();
          clearTimeout(timer);
          active.removeEventListener('abort', done);
        };
        const done = () => {
          try {
            guard();
            active.throwIfAborted();
            if (!ready()) return;
            clean();
            resolve();
          } catch (error) {
            clean();
            reject(error);
          }
        };
        stop = browser.subscribe(done);
        active.addEventListener('abort', done, { once: true });
        // A slow page still yields its actual current image and loading state.
        if (maxWaitMs !== undefined)
          timer = setTimeout(() => {
            clean();
            resolve();
          }, maxWaitMs);
        done();
      });
    const hasSession = browser.getSession() !== null;
    const shown =
      editor.getPresentedContent?.() === owned ||
      editor.getVisibleContents().includes(owned);
    const initialScreenshot =
      presentation === 'background' &&
      input.action === 'screenshot' &&
      !hasSession &&
      Boolean(browser.getSnapshot().url ?? browser.getSnapshot().previewTitle);
    const reveal =
      (created && editor.tabsOwned) ||
      (!shown &&
        input.action !== 'reload' &&
        !(input.action === 'screenshot' && hasSession));
    if (presentation === 'background') {
      if (!hasSession) {
        if (
          browser.codeProject &&
          !browser.getSnapshot().url &&
          input.action !== 'open'
        )
          throw new Error(
            'browser-unavailable: the project tab has no loaded URL; use code_project to start its preview',
          );
        browser.ensureSession?.();
        if (!browser.getSession())
          throw new Error(
            'browser-unavailable: the tab could not start in the background',
          );
      }
    } else if (input.action === 'reload' && !hasSession && !shown) {
      throw new Error(
        'browser-unavailable: the browser tab has not loaded yet',
      );
    } else if (reveal && !editor.revealSpaceView(id)) {
      const pane = paneFor(owned);
      if (!pane || !isCurrentPane(pane))
        throw new Error('browser-unavailable: could not show this browser tab');
      editor.show(pane.id);
      editor.select(id);
    }
    await wait(() => browser.getSession() !== null);
    const session: BrowserSession = browser.getSession()!;
    await until(session.readiness);
    guard();
    active.throwIfAborted();
    if (!session.screenshot)
      throw new Error(
        'screenshot-unavailable: this browser cannot capture its viewport',
      );
    const before = session.getSnapshot();
    let navigationObserved =
      created ||
      initialScreenshot ||
      (input.action === 'open' && before.url === url && !before.error);
    const observe = () => {
      const current = session.getSnapshot();
      navigationObserved ||=
        current.loading ||
        current.documentId !== before.documentId ||
        current.url !== before.url ||
        current.error !== before.error;
    };
    const stopObserving = session.subscribe(observe);
    try {
      if (
        input.action === 'open' &&
        !created &&
        (before.url !== url || before.error)
      )
        await until(session.navigate(url!));
      else if (input.action === 'reload') await until(session.reload());
      guard();
      active.throwIfAborted();
      if (input.action !== 'screenshot' || initialScreenshot)
        await wait(() => {
          observe();
          const current = session.getSnapshot();
          return (
            !!current.error ||
            (navigationObserved &&
              !current.loading &&
              (current.documentId > 0 || current.previewTitle !== undefined))
          );
        }, 10_000);
    } finally {
      stopObserving();
    }
    const state = session.getSnapshot();
    if (state.error) throw new Error(`navigation-failed: ${state.error}`);
    const image = await until(
      session.screenshot(
        input.action === 'screenshot'
          ? { viewport: input.viewport, target: input.target }
          : {},
        active,
      ),
    );
    guard();
    active.throwIfAborted();
    return BrowserExecutionSchema.parse({ result: page(owned), image });
  };
}

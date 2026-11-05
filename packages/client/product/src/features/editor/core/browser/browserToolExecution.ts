import {
  BrowserExecutionSchema,
  BrowserInputSchema,
  type BrowserExecute,
  type BrowserPage,
} from '@repo/api-contracts';
import type {
  EditorPane,
  EditorPaneContent,
} from '../workspace/EditorSpaceContext';
import { pageEditorSpaceAnchor } from '../workspace/usePageEditorSpaceAnchor';
import {
  normalizeBrowserUrl,
  type BrowserSession,
} from '@/platform/BrowserHost';

interface BrowserEditor {
  getPanes(): readonly EditorPane[];
  getContents(workspaceKey?: string): readonly EditorPaneContent[];
  getVisibleContents(): readonly EditorPaneContent[];
  getAnchor(): string | null;
  getWorkspaceKey?(): string | undefined;
  getMainAnchor?(): string | null;
  getFocusedViewId?(): string | null;
  open(content: EditorPaneContent): void;
  show(paneId: string): void;
  select(viewId: string): void;
}

/** Operates on acquired editor content; the platform captures its existing browser guest. */
export function createBrowserToolExecution(deps: {
  workspaceId: string;
  workspaceKey?: string;
  editor: BrowserEditor;
  create(url: string, viewId: string): EditorPaneContent | null;
  assertAccess(): void;
}): BrowserExecute {
  const workspaceKey = deps.workspaceKey ?? deps.workspaceId;
  const pagePrefix = pageEditorSpaceAnchor(workspaceKey, '');
  const tabs = () =>
    deps.editor
      .getContents(deps.workspaceKey)
      .filter(
        (tab) =>
          tab.adapter.browser?.workspaceId === deps.workspaceId &&
          !tab.adapter.signal.aborted,
      );
  const page = (tab: EditorPaneContent): BrowserPage => {
    const browser = tab.adapter.browser!;
    const state = browser.getSnapshot();
    const viewId = tab.adapter.descriptor.viewId;
    const pane = deps.editor.getPanes().find((pane) => pane.tabs.includes(tab));
    const visible = deps.editor.getVisibleContents().includes(tab);
    const selected = visible || pane?.activeViewId === viewId;
    return {
      viewId: tab.adapter.descriptor.viewId,
      url: state.url,
      title: state.title,
      loading: state.loading,
      selected,
      visible,
      focused: visible && deps.editor.getFocusedViewId?.() === viewId,
      ...(browser.codeProject ? { codeProject: browser.codeProject } : {}),
    };
  };
  return async (raw, operationId, signal) => {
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
      const anchor = (deps.editor.getMainAnchor ?? deps.editor.getAnchor)();
      const ownedBrowserAnchor = tabs().some(
        (tab) => anchor === `browser:${tab.adapter.descriptor.viewId}`,
      );
      const currentWorkspace = deps.editor.getWorkspaceKey?.();
      if (
        currentWorkspace !== workspaceKey &&
        !anchor?.startsWith(pagePrefix) &&
        !ownedBrowserAnchor
      )
        throw new Error(
          'workspace-unavailable: open this workspace before using browser',
        );
    };
    guard();
    if (input.action === 'list') return { result: { views: tabs().map(page) } };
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
      tab = deps.create(url!, id) ?? undefined;
      if (!tab)
        throw new Error(
          'browser-unavailable: embedded browsing is unavailable on this platform',
        );
      guard();
      deps.editor.open(tab);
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
    if (!deps.editor.getVisibleContents().includes(owned)) {
      deps.editor.show(owned.adapter.descriptor.paneId);
      deps.editor.select(id);
    }
    await wait(() => browser.getSession() !== null);
    const session: BrowserSession = browser.getSession()!;
    await until(session.readiness);
    guard();
    active.throwIfAborted();
    const before = session.getSnapshot();
    let navigationObserved =
      created ||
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
      if (input.action !== 'screenshot')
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
    if (!session.screenshot)
      throw new Error(
        'screenshot-unavailable: this browser cannot capture its viewport',
      );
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

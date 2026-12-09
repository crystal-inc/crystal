import {
  BROWSER_PLACE_ON_CANVAS_TIMEOUT_MS,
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
  type BrowserState,
} from '@/platform/BrowserHost';
import type { BrowserPagePlacement } from './placeBrowserPageOnCanvas';
import type { BrowserTabCapturer } from '../editor-space/editorSpace';

interface BrowserEditor {
  readonly tabsOwned: boolean;
  getWorkspaceKey(): string | undefined;
  getPaneWorkspaceKey(pane: EditorPane): string | undefined;
  getPanes(): readonly EditorPane[];
  getAnchor(): string | null;
  getMainAnchor(): string | null;
  getMaximizedPaneId?(): string | null;
  getFocusedViewId?(): string | null;
  open(content: EditorPaneContent): void;
  getBrowserOpenTarget(placement: BrowserOpenPlacement): {
    paneId: string;
    open(content: EditorPaneContent): boolean;
  };
  revealSpaceView(viewId: string): boolean;
  show(paneId: string): void;
  select(viewId: string): void;
}

/** Operates on canonical editor tabs; the platform only captures the guest already owned by a tab. */
export function createBrowserToolExecution(deps: {
  workspaceId: string;
  workspaceKey: string;
  editor: BrowserEditor;
  create(url: string, viewId: string, paneId: string): EditorPaneContent | null;
  assertAccess(): void;
  /** Places a page on the workspace's canvas; a `null` capturer means a fresh hidden load. */
  placeOnCanvas?(
    page: {
      state: Pick<BrowserState, 'url' | 'title' | 'selection'>;
      capturer: BrowserTabCapturer | null;
      /** `selection` places `state.selection`; `selector` its first match; else the page. */
      element:
        | { kind: 'selection' }
        | { kind: 'selector'; selector: string }
        | null;
      /** The canvas page to place it on; the page the user is on when absent. */
      pageId?: string;
    },
    signal: AbortSignal,
  ): Promise<BrowserPagePlacement>;
}) {
  const { editor, workspaceId, workspaceKey } = deps;
  const pagePrefix = pageEditorSpaceAnchor(workspaceKey, '');
  const tabs = () =>
    editor
      .getPanes()
      .filter(
        (pane) =>
          !editor.tabsOwned ||
          editor.getPaneWorkspaceKey(pane) === workspaceKey,
      )
      .flatMap((pane) =>
        pane.tabs.filter(
          (tab) =>
            tab.adapter.browser?.workspaceId === workspaceId &&
            !tab.adapter.signal.aborted,
        ),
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
    const selected = pane?.activeViewId === viewId;
    const maximizedPaneId = editor.getMaximizedPaneId?.() ?? null;
    const visible =
      !!pane &&
      selected &&
      !pane.hidden &&
      isCurrentPane(pane) &&
      (maximizedPaneId === null || maximizedPaneId === pane.id);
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
      AbortSignal.timeout(
        input.action === 'place_on_canvas'
          ? BROWSER_PLACE_ON_CANVAS_TIMEOUT_MS
          : 25_000,
      ),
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
    if (input.action === 'place_on_canvas') {
      const place = deps.placeOnCanvas;
      if (!place)
        throw new Error(
          'canvas-unavailable: this workspace cannot place pages on a canvas',
        );
      const url =
        input.url === undefined ? undefined : normalizeBrowserUrl(input.url);
      const shows = (tab: EditorPaneContent) => {
        const state = tab.adapter.browser!.getSnapshot();
        return state.url === url && !state.error;
      };
      // An open tab showing the address answers from its prewarmed capture.
      const source =
        url === undefined
          ? tabs().find((tab) => tab.adapter.descriptor.viewId === input.viewId)
          : (tabs().find(
              (tab) => shows(tab) && tab.adapter.browser!.getCapturer?.(),
            ) ?? tabs().find(shows));
      if (url === undefined && !source)
        throw new Error(
          'unknown-view: browser tab does not exist in this workspace; use list',
        );
      const state = source?.adapter.browser!.getSnapshot();
      if (state?.error) throw new Error(`navigation-failed: ${state.error}`);
      const address = state?.url ?? url;
      if (!address)
        throw new Error(
          'browser-unavailable: the tab shows no page; open a URL first',
        );
      const element = input.element;
      let selection: BrowserState['selection'] = null;
      if (element && 'point' in element) {
        const session = source?.adapter.browser!.getSession();
        if (!session?.elementAt)
          throw new Error(
            'element-unavailable: this tab cannot find an element at a point',
          );
        selection = await session.elementAt(element.point.x, element.point.y);
        if (!selection)
          throw new Error(
            'element-not-found: no element at that point of the tab',
          );
      }
      const placing = place(
        {
          state: { url: address, title: state?.title ?? '', selection },
          capturer: source?.adapter.browser!.getCapturer?.() ?? null,
          element: !element
            ? null
            : 'point' in element
              ? { kind: 'selection' }
              : { kind: 'selector', selector: element.selector },
          ...(input.pageId !== undefined ? { pageId: input.pageId } : {}),
        },
        bounded,
      );
      const placed = await new Promise<BrowserPagePlacement>(
        (resolve, reject) => {
          const abort = () => reject(bounded.reason);
          bounded.addEventListener('abort', abort, { once: true });
          placing
            .then(resolve, reject)
            .finally(() => bounded.removeEventListener('abort', abort));
        },
      );
      const view = source && tabs().includes(source) ? page(source) : null;
      return BrowserExecutionSchema.parse({
        result: {
          placed: {
            url: address,
            name: placed.name,
            pageId: placed.pageId,
            rootIds: placed.rootIds,
            ...(view ? { view } : {}),
          },
        },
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
        ? editor.getBrowserOpenTarget(input.placement ?? 'right')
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
    const canCaptureInPlace =
      input.action === 'screenshot' && browser.getSession() !== null;
    const initialScreenshot =
      presentation === 'background' &&
      input.action === 'screenshot' &&
      !canCaptureInPlace &&
      Boolean(browser.getSnapshot().url ?? browser.getSnapshot().previewTitle);
    const reveal =
      (created && editor.tabsOwned) ||
      (!canCaptureInPlace && !page(owned).visible);
    if (presentation === 'background') {
      if (!browser.getSession()) {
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

import type {
  PipBounds,
  PipRect,
} from '@/shared/picture-in-picture/pipGeometry';
import {
  createPipPlacement,
  type SavedPipPlacement,
} from '@/shared/picture-in-picture/pipPlacement';
import { codeModeCanvasTransform, PIP_ANCHORS } from './codeModeGeometry';
import type { CodeModeSwapAnimation } from './animateCodeModeSwap';
import {
  rememberActiveTab,
  tabAfterLeaving,
} from '../editor-tabs/tabActivationHistory';

export type EditorMode = 'design' | 'code';
export type CodeModeScreen = 'canvas' | 'app';
export type CodeModeBrowserTab = { kind: 'browser'; id: string | null };
export type CodeModeTab =
  | { kind: 'design'; id: string | null }
  | CodeModeBrowserTab;
export const CODE_PROJECT_TAB: CodeModeBrowserTab = {
  kind: 'browser',
  id: null,
};
export const CODE_CANVAS_TAB: CodeModeTab = { kind: 'design', id: null };
export const codeTabKey = (tab: CodeModeTab) =>
  JSON.stringify([tab.kind, tab.id]);
export const sameCodeTab = (a: CodeModeTab | null, b: CodeModeTab | null) =>
  a === b || (!!a && !!b && a.kind === b.kind && a.id === b.id);
const opposite = (screen: CodeModeScreen) =>
  screen === 'app' ? 'canvas' : 'app';

function screenForMain(
  main: CodeModeTab,
  floating: CodeModeTab | null,
  current: CodeModeScreen,
  previousMain: CodeModeTab,
  previousPiP: CodeModeTab | null,
): CodeModeScreen {
  if (main.kind === 'design') return 'canvas';
  if (floating?.kind === 'design') return 'app';
  if (sameCodeTab(main, previousPiP)) return opposite(current);
  if (
    sameCodeTab(main, previousMain) ||
    (floating && sameCodeTab(floating, previousPiP))
  )
    return current;
  return 'app';
}

export interface CodeModeDockLayout {
  closed: boolean;
  designTabs: readonly string[];
  canvasSourceId: string | null;
  activeDesignTabId: string | null;
  detached: CodeModeTab | null;
  alternateBrowser: CodeModeBrowserTab | null;
  views?: Readonly<Record<CodeModeScreen, CodeModeTab>>;
  tabActivationHistory?: readonly string[];
}

export function codeModeTabs(
  dock: Pick<CodeModeDockLayout, 'designTabs' | 'canvasSourceId'>,
  browserIds: readonly string[],
  designIds: ReadonlySet<string>,
): CodeModeTab[] {
  return [
    CODE_PROJECT_TAB,
    CODE_CANVAS_TAB,
    ...browserIds.map((id) => ({ kind: 'browser' as const, id })),
    ...dock.designTabs
      .filter((id) => id !== dock.canvasSourceId && designIds.has(id))
      .map((id) => ({ kind: 'design' as const, id })),
  ];
}

export interface SavedCodePresentation {
  readonly mode: EditorMode;
  readonly mainScreen: CodeModeScreen;
  readonly dock: CodeModeDockLayout;
  readonly pip: SavedPipPlacement;
}

/** Presentation-local ownership: pointer movement never updates the editor shell or document. */
export function createCodeModePresentation(
  animateSwap?: CodeModeSwapAnimation,
  canEnterCode: () => boolean = () => true,
  initial?: SavedCodePresentation,
) {
  let preferredMode: EditorMode = initial?.mode ?? 'design';
  let mode: EditorMode = 'design';
  let mainScreen: CodeModeScreen = initial?.mainScreen ?? 'app';
  let dock: CodeModeDockLayout = initial?.dock ?? {
    closed: false,
    designTabs: [],
    canvasSourceId: null,
    activeDesignTabId: null,
    detached: null,
    alternateBrowser: null,
  };
  let transition: { canvas: PipRect; app: PipRect } | null = null;
  let stopAnimation: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const pip = createPipPlacement({
    anchors: PIP_ANCHORS,
    initialAnchor: 'preview:bottom-right',
    animate: animateSwap,
    initial: initial?.pip,
    notify,
  });
  const isOpeningFloating = (screen: CodeModeScreen) => mainScreen !== screen;
  const isOpeningHidden = (screen: CodeModeScreen) =>
    dock.closed && isOpeningFloating(screen);
  const openingRect = (screen: CodeModeScreen) =>
    transition?.[screen] ??
    (mainScreen === screen ? pip.getBounds().preview : pip.getOpeningRect());
  const withDesignTab = (id: string | null) =>
    id !== null && !dock.designTabs.includes(id)
      ? [...dock.designTabs, id]
      : dock.designTabs;
  const isTucked = (screen: CodeModeScreen) =>
    isOpeningHidden(screen) ||
    (isOpeningFloating(screen) && !!pip.getTucked() && !pip.isSliding());
  const settle = () => {
    transition = null;
    stopAnimation?.();
    stopAnimation = undefined;
  };
  const viewOn = (screen: CodeModeScreen): CodeModeTab =>
    dock.views?.[screen] ??
    (screen === 'app'
      ? CODE_PROJECT_TAB
      : (dock.alternateBrowser ?? {
          kind: 'design',
          id: dock.activeDesignTabId,
        }));
  const mainView = () => viewOn(mainScreen);
  const pipView = () => (dock.closed ? null : viewOn(opposite(mainScreen)));
  const recordActivation = (previous: CodeModeTab, next: CodeModeTab) =>
    rememberActiveTab(
      dock.tabActivationHistory ?? [codeTabKey(previous)],
      codeTabKey(next),
    );
  const detachedFor = (
    view: CodeModeTab | null,
    floating: CodeModeTab | null,
  ) => (sameCodeTab(view, floating) ? view : null);
  const assign = (
    main: CodeModeTab,
    floating: CodeModeTab | null,
    detached: CodeModeTab | null,
    remember = true,
  ) => {
    if (sameCodeTab(main, floating)) floating = null;
    const previousMain = mainView();
    const previousPiP = pipView();
    const nextScreen = screenForMain(
      main,
      floating,
      mainScreen,
      previousMain,
      previousPiP,
    );
    const other =
      floating ?? (main.kind === 'design' ? CODE_PROJECT_TAB : CODE_CANVAS_TAB);
    const views =
      nextScreen === 'app'
        ? { app: main, canvas: other }
        : { app: other, canvas: main };
    settle();
    mainScreen = nextScreen;
    dock = {
      ...dock,
      views,
      closed: !floating,
      detached: detachedFor(detached, floating),
      alternateBrowser: views.canvas.kind === 'browser' ? views.canvas : null,
      activeDesignTabId:
        views.canvas.kind === 'design'
          ? views.canvas.id
          : dock.activeDesignTabId,
      tabActivationHistory: remember
        ? recordActivation(previousMain, main)
        : dock.tabActivationHistory,
    };
    notify();
  };
  const replacement = (
    leaving: CodeModeTab,
    candidates: readonly CodeModeTab[],
    excluded: CodeModeTab | null,
    closing = false,
  ) => {
    const at = candidates.findIndex((tab) => sameCodeTab(tab, leaving));
    const available = (tab: CodeModeTab) =>
      !sameCodeTab(tab, leaving) && !sameCodeTab(tab, excluded);
    const remaining = candidates.filter(available);
    const neighbor = (eligible: (tab: CodeModeTab) => boolean) =>
      candidates.slice(at + 1).find(eligible) ??
      candidates.slice(0, Math.max(at, 0)).reverse().find(eligible);
    let fallback = neighbor(available);
    if (closing && leaving.kind === 'browser')
      fallback =
        neighbor((tab) => available(tab) && tab.kind === 'browser') ?? fallback;
    const key = tabAfterLeaving(
      dock.tabActivationHistory,
      remaining.map(codeTabKey),
      fallback && codeTabKey(fallback),
    );
    return remaining.find((tab) => codeTabKey(tab) === key);
  };
  const refreshMode = () => {
    const next = canEnterCode() ? preferredMode : 'design';
    if (mode === next) return;
    settle();
    pip.settle();
    mode = next;
    notify();
  };
  const swapScreens = () => {
    if (mode !== 'code' || dock.closed) return;
    const main = mainView();
    const floating = pipView();
    if (!floating) return;
    if (main.kind === 'design' && floating.kind === 'design') {
      assign(floating, main, null);
      return;
    }
    dock = {
      ...dock,
      detached: null,
      tabActivationHistory: recordActivation(main, floating),
    };
    pip.settle();
    const from = { canvas: openingRect('canvas'), app: openingRect('app') };
    settle();
    mainScreen = opposite(mainScreen);
    if (animateSwap && !pip.getTucked()) {
      const to = { canvas: openingRect('canvas'), app: openingRect('app') };
      // Identity also retires callbacks from an interrupted or reversed swap.
      let current = from;
      transition = current;
      const cancel = animateSwap((progress) => {
        if (transition !== current) return;
        current = {
          canvas: interpolateRect(from.canvas, to.canvas, progress),
          app: interpolateRect(from.app, to.app, progress),
        };
        transition = progress < 1 ? current : null;
        if (!transition) stopAnimation = undefined;
        notify();
      });
      if (transition) stopAnimation = cancel;
      else cancel();
    }
    notify();
  };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    capture(): SavedCodePresentation {
      return { mode: preferredMode, mainScreen, dock, pip: pip.capture() };
    },
    restoreDockTabs(
      browserIds: ReadonlySet<string>,
      designIds: ReadonlySet<string>,
      savedBrowserId: string | null = null,
    ) {
      const contains = (tab: CodeModeTab | null) =>
        tab === null ||
        tab.id === null ||
        (tab.kind === 'design' ? designIds : browserIds).has(tab.id);
      const designTabs = dock.designTabs.filter((id) => designIds.has(id));
      const detached = contains(dock.detached) ? dock.detached : null;
      const activeDesignTabId =
        dock.activeDesignTabId && designIds.has(dock.activeDesignTabId)
          ? dock.activeDesignTabId
          : null;
      const canvasSourceId =
        dock.canvasSourceId && designIds.has(dock.canvasSourceId)
          ? dock.canvasSourceId
          : null;
      const views = dock.views;
      const savedApp =
        !views && savedBrowserId && browserIds.has(savedBrowserId)
          ? { kind: 'browser' as const, id: savedBrowserId }
          : viewOn('app');
      let app = contains(savedApp) ? savedApp : CODE_PROJECT_TAB;
      const savedCanvas = viewOn('canvas');
      let canvas = contains(savedCanvas) ? savedCanvas : CODE_CANVAS_TAB;
      if (sameCodeTab(app, canvas)) {
        const complement =
          app.kind === 'design' ? CODE_PROJECT_TAB : CODE_CANVAS_TAB;
        if (mainScreen === 'app') canvas = complement;
        else app = complement;
      }
      const restored = { app, canvas };
      const restoredDetached = dock.closed
        ? null
        : detachedFor(detached, restored[opposite(mainScreen)]);
      if (
        designTabs.length === dock.designTabs.length &&
        restoredDetached === dock.detached &&
        activeDesignTabId === dock.activeDesignTabId &&
        canvasSourceId === dock.canvasSourceId &&
        sameCodeTab(views?.app ?? null, app) &&
        sameCodeTab(views?.canvas ?? null, canvas)
      )
        return;
      dock = {
        ...dock,
        designTabs,
        detached: restoredDetached,
        alternateBrowser: canvas.kind === 'browser' ? canvas : null,
        activeDesignTabId,
        canvasSourceId,
        views: restored,
      };
      notify();
    },
    getMode: () => mode,
    getMainScreen: () => mainScreen,
    getScreenView: viewOn,
    getMainView: mainView,
    getPipView: pipView,
    isScreenVisible: (screen: CodeModeScreen) => !isTucked(screen),
    selectView(view: CodeModeTab) {
      if (mode !== 'code' || sameCodeTab(view, mainView())) return;
      if (sameCodeTab(view, pipView())) {
        swapScreens();
        return;
      }
      assign(view, pipView(), dock.detached);
    },
    placeViewInPip(
      view: CodeModeTab,
      keepTab: boolean,
      candidates: readonly CodeModeTab[],
    ) {
      if (mode !== 'code') return;
      const main = sameCodeTab(view, mainView())
        ? replacement(view, candidates, null)
        : mainView();
      if (!main) return;
      if (view.kind === 'design')
        dock = { ...dock, designTabs: withDesignTab(view.id) };
      assign(main, view, keepTab ? null : view);
      if (pip.getTucked()) pip.reveal();
    },
    closeView(view: CodeModeTab, candidates: readonly CodeModeTab[]) {
      if (mode !== 'code' || view.id === null) return;
      if (sameCodeTab(view, mainView())) {
        const floating = pipView();
        const next =
          replacement(view, candidates, dock.detached, true) ??
          floating ??
          CODE_PROJECT_TAB;
        if (next)
          assign(
            next,
            sameCodeTab(next, floating) ? null : floating,
            sameCodeTab(next, floating) ? null : dock.detached,
          );
      } else if (sameCodeTab(view, pipView())) {
        const complement =
          mainView().kind === 'browser' ? CODE_CANVAS_TAB : CODE_PROJECT_TAB;
        assign(mainView(), complement, null);
      }
      const designTabs =
        view.kind === 'design'
          ? dock.designTabs.filter((id) => id !== view.id)
          : dock.designTabs;
      const history = dock.tabActivationHistory;
      if (
        designTabs.length !== dock.designTabs.length ||
        history?.includes(codeTabKey(view))
      ) {
        dock = {
          ...dock,
          designTabs,
          tabActivationHistory: history?.filter(
            (key) => key !== codeTabKey(view),
          ),
        };
        notify();
      }
    },
    setCanvasSource(id: string) {
      if (dock.canvasSourceId === id) return;
      const existing = { kind: 'design', id } as const;
      const replaceWithBase = (view: CodeModeTab) =>
        sameCodeTab(view, existing) ? CODE_CANVAS_TAB : view;
      dock = {
        ...dock,
        canvasSourceId: id,
        views: dock.views
          ? {
              app: replaceWithBase(viewOn('app')),
              canvas: replaceWithBase(viewOn('canvas')),
            }
          : undefined,
        designTabs: dock.designTabs.filter((tabId) => tabId !== id),
        activeDesignTabId:
          dock.activeDesignTabId === id ? null : dock.activeDesignTabId,
        detached: sameCodeTab(dock.detached, existing)
          ? CODE_CANVAS_TAB
          : dock.detached,
        tabActivationHistory: dock.tabActivationHistory?.filter(
          (key) => key !== codeTabKey(existing),
        ),
      };
      notify();
    },
    openCanvasTab(id: string) {
      if (mode !== 'code') return;
      const view: CodeModeTab =
        id === dock.canvasSourceId ? CODE_CANVAS_TAB : { kind: 'design', id };
      const main = mainView();
      const floating = pipView();
      if (sameCodeTab(view, main)) return;
      dock = { ...dock, designTabs: withDesignTab(view.id) };
      if (sameCodeTab(view, floating)) swapScreens();
      else if (main.kind === 'browser' && floating?.kind === 'design')
        assign(view, main, null);
      else assign(view, floating, dock.detached);
    },
    closeCanvasTab(view: CodeModeTab, candidates: readonly CodeModeTab[]) {
      if (mode !== 'code' || view.kind !== 'design') return;
      const canvases = candidates.filter((tab) => tab.kind === 'design');
      if (
        canvases.length <= 1 ||
        !canvases.some((tab) => sameCodeTab(tab, view))
      )
        return;
      const main = mainView();
      const floating = pipView();
      const closesMain = sameCodeTab(view, main);
      const closesPiP = sameCodeTab(view, floating);
      const nextCanvas = replacement(view, canvases, null, true);
      if (!nextCanvas) return;
      const promote = view.id === null ? nextCanvas : null;
      const normalize = (tab: CodeModeTab) =>
        sameCodeTab(tab, promote) ? CODE_CANVAS_TAB : tab;
      const nextMain = normalize(
        closesMain
          ? (replacement(view, candidates, null) ?? floating ?? nextCanvas)
          : main,
      );
      const nextPiP = closesPiP
        ? main.kind === 'browser'
          ? nextCanvas
          : CODE_PROJECT_TAB
        : floating;
      const detachedNext =
        dock.detached && !sameCodeTab(dock.detached, view)
          ? normalize(dock.detached)
          : null;
      let history: readonly string[] | undefined = dock.tabActivationHistory
        ?.filter((key) => key !== codeTabKey(view))
        .map((key) =>
          promote && key === codeTabKey(promote)
            ? codeTabKey(CODE_CANVAS_TAB)
            : key,
        );
      if (closesMain)
        history = rememberActiveTab(history, codeTabKey(nextMain));
      dock = {
        ...dock,
        canvasSourceId: promote ? promote.id : dock.canvasSourceId,
        designTabs: dock.designTabs.filter(
          (id) => id !== view.id && id !== promote?.id,
        ),
        tabActivationHistory: history,
      };
      if (closesMain || closesPiP || promote) {
        assign(nextMain, nextPiP && normalize(nextPiP), detachedNext, false);
      } else {
        notify();
      }
    },
    syncCanvasTabs(
      designIds: ReadonlySet<string>,
      active: string | null,
      browserIds: readonly string[],
    ) {
      const base = dock.canvasSourceId;
      const baseRemoved = base !== null && !designIds.has(base);
      const canvasSourceId = baseRemoved
        ? active && designIds.has(active)
          ? active
          : (designIds.values().next().value ?? null)
        : base;
      const invalid = (tab: CodeModeTab | null) =>
        tab?.kind === 'design' &&
        (tab.id === null ? baseRemoved : !designIds.has(tab.id));
      const designTabs = dock.designTabs.filter(
        (id) => designIds.has(id) && id !== canvasSourceId,
      );
      const main = mainView();
      const floating = pipView();
      if (
        designTabs.length === dock.designTabs.length &&
        !baseRemoved &&
        !invalid(main) &&
        !invalid(floating)
      )
        return;
      const candidates = codeModeTabs(dock, browserIds, designIds);
      const promoted =
        baseRemoved && canvasSourceId !== null
          ? { kind: 'design' as const, id: canvasSourceId }
          : null;
      const normalize = (tab: CodeModeTab) =>
        sameCodeTab(tab, promoted) ? CODE_CANVAS_TAB : tab;
      const nextMain = normalize(
        invalid(main)
          ? (replacement(main, candidates, dock.detached, true) ??
              CODE_CANVAS_TAB)
          : main,
      );
      const nextPiP = invalid(floating)
        ? sameCodeTab(nextMain, CODE_CANVAS_TAB)
          ? CODE_PROJECT_TAB
          : CODE_CANVAS_TAB
        : floating && normalize(floating);
      const remaining = new Set(
        candidates.filter((tab) => !invalid(tab)).map(codeTabKey),
      );
      let history: readonly string[] | undefined = dock.tabActivationHistory
        ?.filter((key) => remaining.has(key))
        .map((key) =>
          promoted && key === codeTabKey(promoted)
            ? codeTabKey(CODE_CANVAS_TAB)
            : key,
        );
      if (invalid(main))
        history = rememberActiveTab(history, codeTabKey(nextMain));
      dock = {
        ...dock,
        designTabs,
        canvasSourceId,
        tabActivationHistory: history,
      };
      const detached = dock.detached;
      assign(
        nextMain,
        nextPiP,
        detached && !invalid(detached) ? normalize(detached) : null,
        false,
      );
    },
    isCanvasEditable: () =>
      mode === 'design' ||
      (mainScreen === 'canvas' &&
        viewOn('canvas').kind === 'design' &&
        !transition),
    getDockLayout: () => dock,
    isOpeningHidden,
    getPipDropRect() {
      return mode === 'code' && !dock.closed && !pip.getTucked()
        ? openingRect(mainScreen === 'app' ? 'canvas' : 'app')
        : null;
    },
    closePip() {
      const floating = pipView();
      if (mode === 'code' && floating) assign(mainView(), null, null);
    },
    getCanvasRect: () => openingRect('canvas'),
    // Rendering stays at the full pane size; the opening only presents its pixels.
    getCanvasViewportRect: () => pip.getBounds().preview,
    getCanvasTransform(screen: CodeModeScreen = 'canvas') {
      return codeModeCanvasTransform(
        openingRect(screen),
        pip.getBounds().preview,
      );
    },
    getOpeningRect: openingRect,
    isSwitching: () => transition !== null,
    finishTransition() {
      if (!transition && !pip.isSliding()) return;
      settle();
      pip.settle();
      notify();
    },
    swapScreens,
    getRect: pip.getRect,
    getBounds: pip.getBounds,
    getTucked: pip.getTucked,
    getTuckedEdge: () => pip.getTucked()?.edge ?? null,
    movePipHandle: pip.moveHandle,
    dropPipHandle: pip.dropHandle,
    isPipSliding: pip.isSliding,
    isCanvasTucked: () =>
      viewOn('canvas').kind !== 'design' || isTucked('canvas'),
    isProjectVisible: () =>
      (['app', 'canvas'] as const).some(
        (screen) =>
          sameCodeTab(viewOn(screen), CODE_PROJECT_TAB) && !isTucked(screen),
      ),
    revealPip: pip.reveal,
    setBounds(next: PipBounds) {
      pip.setBounds(next, settle);
    },
    setMode(next: EditorMode) {
      if (next === 'code' && !canEnterCode()) return;
      preferredMode = next;
      refreshMode();
    },
    refreshMode,
    move(position: Pick<PipRect, 'x' | 'y'>) {
      settle();
      pip.move(position);
    },
    resize(
      next: Pick<PipRect, 'width' | 'height'>,
      position: Pick<PipRect, 'x' | 'y'>,
    ) {
      settle();
      pip.resize(next, position);
    },
    park: pip.park,
  };
}
export type CodeModePresentation = ReturnType<
  typeof createCodeModePresentation
>;

function interpolateRect(
  from: PipRect,
  to: PipRect,
  progress: number,
): PipRect {
  if (progress >= 1) return to;
  return {
    x: from.x + (to.x - from.x) * progress,
    y: from.y + (to.y - from.y) * progress,
    width: from.width + (to.width - from.width) * progress,
    height: from.height + (to.height - from.height) * progress,
  };
}

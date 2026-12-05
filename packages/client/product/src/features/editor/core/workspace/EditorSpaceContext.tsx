import {
  codeModeTabs,
  type CodeModePresentation,
  type CodeModeTab,
} from '../code-mode/codeModePresentation';
import { SPACES_ENABLED } from '../editor-tabs/spacesEnabled';
import {
  browserMatchesAddress,
  isSavedBrowserPreview,
} from '../browser/browserContent';
import type { BrowserOpenPlacement } from '@repo/api-contracts';
import {
  sameCodeProjectPreview,
  type CodeProjectReference,
} from '../code-projects/codeProjectPreviews';
import { useOptionalEditorTabsOwner } from '../hooks/useEditorTabs';
import {
  editorTabAnchor,
  editorTabWorkspaceKey,
  isPanelSpace,
  mainViewAnchor,
  mainViewResource,
  sameViewResource,
  tabOwnerWorkspaceKey,
  type EditorTab,
  type EditorViewResource,
  type SplitSide,
} from '../editor-tabs/editorTabs';
import { recentViewOf } from '../editor-tabs/recentEditorViews';
import {
  rememberActiveTab,
  tabAfterLeaving,
} from '../editor-tabs/tabActivationHistory';
import { createSharedResourceBudget } from '@repo/renderer';
import {
  createContext,
  use,
  useCallback,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  createEditorSpaceStorage,
  type SavedEditorSpace,
  type SavedEditorTab,
} from '../storage/editorSpaceStorage';
import { createPortal } from 'react-dom';
import { createEditorSpacePersistence } from '../editor-space/editorSpacePersistence';
import { createEditorPaneLayout } from '../editor-space/editorPaneLayout';
import { createToolsContent } from '../editor-space/toolsContent';
import {
  findSpaceCanvasTab,
  type SpaceSplitPlacement,
  type SpaceTabDrop,
} from '../editor-space/panelSpaceDock';
import {
  FIRST_PANEL_SPACE_PANE,
  SECOND_PANEL_SPACE_PANE,
  isPanelSpacePane,
  nextPanelSpacePane,
  type PanelSpacePaneId,
} from '../editor-space/panelSpacePanes';
import { useMountEffect } from '@repo/shared/react';
import {
  canvasPageResource,
  createEditorSpace,
  type CanvasResourceDescriptor,
  type EditorContentAdapter,
} from '../editor-space/editorSpace';
import { storedWorkspaceRefKey } from '@/features/workspace-runtime/storedWorkspaceRef';
import { mainCanvasSession } from './currentMainCanvasSession';
import type { CanvasSession } from './canvasSession';
import type { createWorkspaceCanvasViewState } from './workspaceCanvasViewState';

export interface EditorPaneContent {
  readonly adapter: EditorContentAdapter;
  readonly render: ReactNode;
  readonly title?: string;
  readonly canvasLayers?: ReturnType<
    typeof createWorkspaceCanvasViewState
  >['layers'];
  readonly bindCanvasSession?: (session: CanvasSession) => () => void;
  close(): void;
}
interface CodeBrowserTabs {
  readonly workspaceKey: string | undefined;
  readonly tabs: readonly EditorPaneContent[];
  readonly activeViewId: string | null;
}

export interface EditorPane {
  readonly id: string;
  readonly tabs: readonly EditorPaneContent[];
  readonly activeViewId: string | null;
  readonly tabActivationHistory?: readonly string[];
  readonly hidden: boolean;
  /**
   * The place this pane belongs to — today, the Main page it was opened
   * beside — or `null` for a pane that belongs everywhere. A pane is only on
   * screen while the space's current anchor matches; leaving its page leaves
   * it behind, and returning brings it back. Opaque here: the container
   * compares keys and never interprets them.
   */
  readonly anchor: string | null;
}

function updatePaneTabs(
  pane: EditorPane,
  tabs: readonly EditorPaneContent[],
  activeViewId: string | null,
): EditorPane {
  let history = pane.tabActivationHistory;
  if (pane.activeViewId && pane.activeViewId !== activeViewId)
    history = rememberActiveTab(history, pane.activeViewId);
  if (activeViewId) history = rememberActiveTab(history, activeViewId);
  const ids = new Set(tabs.map((tab) => tab.adapter.descriptor.viewId));
  return {
    ...pane,
    tabs,
    activeViewId,
    tabActivationHistory: history?.filter((id) => ids.has(id)),
  };
}

function paneTabAfterLeaving(
  pane: EditorPane,
  remaining: readonly EditorPaneContent[],
  fallback: EditorPaneContent | undefined,
) {
  return (
    tabAfterLeaving(
      pane.tabActivationHistory,
      remaining.map((tab) => tab.adapter.descriptor.viewId),
      fallback?.adapter.descriptor.viewId,
    ) ?? null
  );
}

/** Where the space currently is, as an opaque key panes are anchored to. */
export interface EditorSpaceAnchorSource {
  upgrade?(anchor: string): string;
  get(): string | null;
  /** Fires when the current anchor changes or an anchor stops existing. */
  subscribe(listener: () => void): () => void;
  /**
   * Whether the place an anchor names still exists. A pane anchored to a
   * place that is gone — its page was deleted — can never be shown again,
   * so the space closes it. Anchors this source does not recognise exist.
   */
  exists(anchor: string): boolean;
}
const NO_ANCHOR = () => null;

/** Whether a pane belongs where the space currently is. */
export function isAnchoredAt(
  pane: Pick<EditorPane, 'anchor'>,
  anchor: string | null,
): boolean {
  return pane.anchor === null || pane.anchor === anchor;
}
const noAnchorSubscribe = () => () => {};
/** Where the active tab puts the space: its side-pane anchor and Main's. */
function placeOf(
  activeTab: EditorTab | undefined,
  pageAnchor: string | null,
): {
  anchor: string | null;
  mainAnchor: string | null;
  splitActive: boolean;
  mainSide: SplitSide;
} {
  if (!activeTab)
    return {
      anchor: pageAnchor,
      mainAnchor: pageAnchor,
      splitActive: false,
      mainSide: 'left',
    };
  const resource = activeTab.resource;
  return {
    anchor: editorTabAnchor(activeTab),
    mainAnchor: mainViewAnchor(activeTab),
    splitActive: resource.kind === 'split',
    mainSide: resource.kind === 'split' ? resource.mainSide : 'left',
  };
}
export interface WorkArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
const EMPTY_AREA: WorkArea = { x: 0, y: 0, width: 0, height: 0 };
const ContentContext = createContext<{
  active: boolean;
  outlet: HTMLElement | null;
  movable: boolean;
} | null>(null);
export function useEditorContentMount() {
  return use(ContentContext);
}
export function EditorContentPresentation({
  children,
}: {
  children: ReactNode;
}) {
  const mount = useEditorContentMount();
  return mount
    ? mount.active && mount.outlet
      ? createPortal(children, mount.outlet)
      : null
    : children;
}

export interface EditorSpacePersistence {
  readonly ownerId: string;
  readonly content: Readonly<
    Record<
      string,
      (
        tab: SavedEditorTab,
        context: { anchor: string | null },
      ) => EditorPaneContent | null
    >
  >;
}

/** Tabs own canonical content, while an outlet owns only the currently visible runtime. */
/** Canonical pages prove their own document; browser spaces retain their creating strip's identity. */
function contentWorkspaceKey(tab: EditorTab) {
  const view = mainViewResource(tab);
  return view.kind === 'canvas' || view.reference
    ? editorTabWorkspaceKey(view)
    : tabOwnerWorkspaceKey(tab);
}

function useOwnedEditorSpace(
  space: ReturnType<typeof createEditorSpace>,
  persistence?: EditorSpacePersistence,
) {
  const tabsOwner = useOptionalEditorTabsOwner();
  const tabSnapshot = useSyncExternalStore(
    tabsOwner?.controller.subscribe ?? noAnchorSubscribe,
    tabsOwner?.controller.getSnapshot ?? (() => null),
  );
  const activeTab = tabSnapshot?.tabs.find(
    (tab) => tab.id === tabSnapshot.activeTabId,
  );
  const [resourceBudgets] = useState(createSharedResourceBudget);
  const [storage] = useState(() =>
    persistence ? createEditorSpaceStorage(persistence.ownerId) : null,
  );
  const [initial] = useState(() => storage?.read() ?? null);
  const [layoutOwner] = useState(() => createEditorPaneLayout(initial?.layout));
  const layout = useSyncExternalStore(
    layoutOwner.subscribe,
    layoutOwner.getSnapshot,
  );
  const [panes, setPanesState] = useState<readonly EditorPane[]>(
    () =>
      initial?.panes.flatMap((pane) => {
        // With Spaces off, only Main's own pane is restored.
        if (!SPACES_ENABLED && pane.id !== 'main') return [];
        const tabs = pane.tabs.flatMap((tab) => {
          const kind = tab.descriptor.resource.kind;
          const restore =
            persistence && Object.hasOwn(persistence.content, kind)
              ? persistence.content[kind]
              : undefined;
          const restored =
            kind === 'tools'
              ? createToolsContent(pane.id, tab.descriptor)
              : restore?.(tab, { anchor: pane.anchor ?? null });
          return restored ? [restored] : [];
        });
        // Upgrade the previous empty picker to an owned new tab on restore.
        const picker =
          pane.activeViewId === null ? createToolsContent(pane.id) : null;
        if (picker) tabs.push(picker);
        return tabs.length
          ? [
              {
                ...pane,
                anchor: pane.anchor ?? null,
                tabs,
                activeViewId:
                  picker?.adapter.descriptor.viewId ??
                  (tabs.some(
                    (tab) =>
                      tab.adapter.descriptor.viewId === pane.activeViewId,
                  )
                    ? pane.activeViewId
                    : tabs[0]!.adapter.descriptor.viewId),
              },
            ]
          : [];
      }) ?? [],
  );
  // A preview's HTML lives only in its browser session. Keep any durable
  // tabs beside it, and drop the Space if the preview was all it contained.
  const [expiredPreviewSpaces] = useState(() => {
    const anchors = new Set<string>();
    for (const pane of initial?.panes ?? []) {
      if (
        pane.anchor &&
        isPanelSpacePane(pane.id) &&
        pane.tabs.some(isSavedBrowserPreview) &&
        !panes.some((restored) => restored.anchor === pane.anchor)
      )
        anchors.add(pane.anchor);
    }
    return anchors;
  });
  const panesRef = useRef(panes);
  const mainViews = useRef(
    new Map(initial?.mainViews.map((view) => [view.key, view.viewState]) ?? []),
  );
  const focusedSpacePanes = useRef(
    new Map(Object.entries(initial?.focusedSpacePanes ?? {})),
  );
  const savedCodeBrowsers = useRef(
    new Map(initial?.codeBrowsers?.map((entry) => [entry.workspaceKey, entry])),
  );
  const captureTab = (
    tab: EditorPaneContent,
    paneId: string,
  ): SavedEditorTab => ({
    descriptor: {
      ...tab.adapter.descriptor,
      paneId,
      resource: { ...tab.adapter.descriptor.resource },
    },
    title: tab.adapter.getMetadata?.().title || tab.title,
    viewState: tab.adapter.captureViewState?.() ?? null,
  });
  const captureCodeBrowsers = (): NonNullable<
    SavedEditorSpace['codeBrowsers']
  > => {
    const current = codeBrowsersRef.current;
    if (current?.workspaceKey) {
      const tabs = current.tabs
        .map((tab) => captureTab(tab, 'presentation'))
        .filter((tab) => !isSavedBrowserPreview(tab));
      if (tabs.length) {
        savedCodeBrowsers.current.set(current.workspaceKey, {
          workspaceKey: current.workspaceKey,
          tabs,
          activeViewId: tabs.some(
            (tab) => tab.descriptor.viewId === current.activeViewId,
          )
            ? current.activeViewId
            : null,
        });
      } else {
        savedCodeBrowsers.current.delete(current.workspaceKey);
      }
    }
    return [...savedCodeBrowsers.current.values()];
  };
  const persistenceOwner = useRef<ReturnType<
    typeof createEditorSpacePersistence
  > | null>(null);
  const getPersistenceOwner = () => {
    // Events and mount lifecycle own checkpoint creation; rendering never reads the live refs.
    if (!persistenceOwner.current)
      persistenceOwner.current = createEditorSpacePersistence(() =>
        storage?.write({
          version: 1,
          layout: layoutOwner.getSnapshot(),
          panes: panesRef.current.map((pane) => ({
            ...pane,
            tabs: pane.tabs.map((tab) => captureTab(tab, pane.id)),
          })),
          codeBrowsers: captureCodeBrowsers(),
          focusedSpacePanes: Object.fromEntries(focusedSpacePanes.current),
          mainViews: [...mainViews.current].map(([key, viewState]) => ({
            key,
            viewState,
          })),
        }),
      );
    return persistenceOwner.current;
  };
  const checkpoint = () => getPersistenceOwner().request();
  const setPanes = (
    update: (previous: readonly EditorPane[]) => readonly EditorPane[],
  ) => {
    panesRef.current = update(panesRef.current);
    setPanesState(panesRef.current);
    checkpoint();
  };
  // Live view ownership, not a derived cache. Lifetime ends only on explicit close or product teardown.
  const owners = useRef(
    new Map(
      panes.flatMap((pane) =>
        pane.tabs.map((tab) => [tab.adapter.descriptor.viewId, tab] as const),
      ),
    ),
  );
  const subscriptions = useRef(new Map<string, () => void>());
  const borrowedMain = useRef<{ viewId: string; release(): void } | null>(null);
  const [borrowedMainId, setBorrowedMainId] = useState<string | null>(null);
  const getMainCanvasViewId = () =>
    borrowedMain.current?.viewId ?? 'main-canvas';
  const observeContent = (content: EditorPaneContent) => {
    const id = content.adapter.descriptor.viewId;
    if (subscriptions.current.has(id)) return;
    const releaseState = content.adapter.subscribeViewState?.(() => {
      checkpoint();
      if (content.adapter.browser && space.getFocusedViewId() === id)
        rememberSpaceContent(content);
    });
    const metadata = () => {
      tabsOwner?.controller.updateTitle(
        id,
        content.adapter.getMetadata?.().title ?? '',
      );
      checkpoint();
    };
    const releaseMetadata = content.adapter.subscribeMetadata?.(metadata);
    subscriptions.current.set(id, () => {
      releaseState?.();
      releaseMetadata?.();
    });
  };
  const lifetime = useRef(0);
  const [outlets, setOutlets] = useState<ReadonlyMap<string, HTMLElement>>(
    new Map(),
  );
  // Presentation overrides are deliberately outside the persisted pane owners.
  type Presentation =
    | {
        readonly content: EditorPaneContent | null;
        readonly workspaceKey: string | undefined;
        readonly isVisible: (() => boolean) | undefined;
        readonly isSpaceVisible: (() => boolean) | undefined;
        readonly codeMode: CodeModePresentation | undefined;
      }
    | undefined;
  const [presentation, setPresentation] = useState<Presentation>();
  const presentationRef = useRef<Presentation>(undefined);
  const projectPreviewOpener = useRef<{
    workspaceKey: string | undefined;
    open(
      project: CodeProjectReference,
      alreadyStarted?: true,
      signal?: AbortSignal,
      confirm?: () => Promise<boolean>,
    ): Promise<void>;
    isMain(project: CodeProjectReference): boolean;
    close?(): void;
  } | null>(null);
  const projectOpenRevision = useRef(0);
  const [codeBrowsers, setCodeBrowsers] = useState<CodeBrowserTabs | null>(
    null,
  );
  const codeBrowsersRef = useRef<CodeBrowserTabs | null>(null);
  const publishCodeBrowsers = (next: CodeBrowserTabs | null) => {
    codeBrowsersRef.current = next;
    setCodeBrowsers(next);
    checkpoint();
  };
  const releaseCodeBrowsers = () => {
    const browsers = codeBrowsersRef.current;
    if (!browsers) return;
    checkpoint();
    publishCodeBrowsers(null);
    for (const browser of browsers.tabs) {
      const id = browser.adapter.descriptor.viewId;
      subscriptions.current.get(id)?.();
      subscriptions.current.delete(id);
      browser.close();
    }
  };
  const restoreCodeBrowsers = (workspaceKey: string | undefined) => {
    if (!workspaceKey || codeBrowsersRef.current?.workspaceKey === workspaceKey)
      return;
    releaseCodeBrowsers();
    const saved = savedCodeBrowsers.current.get(workspaceKey);
    if (!saved || !persistence?.content.browser) return;
    const ids = new Set(owners.current.keys());
    const tabs = saved.tabs.flatMap((tab) => {
      const { viewId, paneId, resource } = tab.descriptor;
      if (
        ids.has(viewId) ||
        paneId !== 'presentation' ||
        resource.kind !== 'browser'
      )
        return [];
      const restored = persistence.content.browser?.(tab, { anchor: null });
      if (!restored) return [];
      ids.add(viewId);
      observeContent(restored);
      return [restored];
    });
    publishCodeBrowsers({
      workspaceKey,
      tabs,
      activeViewId: tabs.some(
        (tab) => tab.adapter.descriptor.viewId === saved.activeViewId,
      )
        ? saved.activeViewId
        : null,
    });
  };
  const tabController = tabsOwner?.controller;
  const present = (
    content: EditorPaneContent | null | undefined,
    isVisible?: () => boolean,
    isSpaceVisible?: () => boolean,
    codeMode?: CodeModePresentation,
    workspaceKey = currentWorkspaceKey(),
  ) => {
    const previous = presentationRef.current;
    const next =
      content === undefined
        ? undefined
        : previous?.content === content &&
            previous.workspaceKey === workspaceKey &&
            previous.isVisible === isVisible &&
            previous.isSpaceVisible === isSpaceVisible &&
            previous.codeMode === codeMode
          ? previous
          : { content, workspaceKey, isVisible, isSpaceVisible, codeMode };
    presentationRef.current = next;
    setPresentation(next);
    const entering =
      next && (!previous || previous.workspaceKey !== workspaceKey);
    if (entering) restoreCodeBrowsers(workspaceKey);
    if (next && (entering || !!previous?.content !== !!content)) {
      const snapshot = tabController?.getSnapshot();
      codeMode?.restoreDockTabs(
        new Set(
          codeBrowsersRef.current?.tabs.map(
            (tab) => tab.adapter.descriptor.viewId,
          ),
        ),
        new Set(
          snapshot?.tabs
            .filter((tab) => tab.resource.kind === 'canvas')
            .map((tab) => tab.id),
        ),
        codeBrowsersRef.current?.activeViewId,
        snapshot?.activeTabId,
        !!content,
      );
    }
  };
  const [workArea, setWorkArea] = useState(EMPTY_AREA);
  const [anchorSource, setAnchorSource] =
    useState<EditorSpaceAnchorSource | null>(null);
  const anchorSourceRef = useRef<EditorSpaceAnchorSource | null>(null);
  const pageAnchor = useSyncExternalStore(
    anchorSource?.subscribe ?? noAnchorSubscribe,
    anchorSource?.get ?? NO_ANCHOR,
  );
  // The active tab's anchor owns the side pane; Main's own content (a browser
  // in Main) belongs to the anchor of the view filling Main — for a split,
  // its primary view, which is also a tab of its own.
  const { anchor, mainAnchor, splitActive, mainSide } = placeOf(
    activeTab,
    pageAnchor,
  );
  // Read in event handlers, where the subscribed value may be a render behind.
  const currentTab = () => {
    const snapshot = tabsOwner?.controller.getSnapshot();
    return snapshot?.tabs.find((tab) => tab.id === snapshot.activeTabId);
  };
  const currentWorkspaceKey = () => {
    const tab = currentTab();
    return getWorkspaceKey() ?? (tab ? contentWorkspaceKey(tab) : undefined);
  };
  const currentPresentation = () => {
    const shown = presentationRef.current;
    return shown?.workspaceKey === currentWorkspaceKey() ? shown : undefined;
  };
  const isCodePresentationActive = () =>
    !isPanelSpace(currentTab()?.resource) && !!currentPresentation();
  const activeCodeBrowser = (browsers: CodeBrowserTabs | null) =>
    browsers?.tabs.find(
      (item) => item.adapter.descriptor.viewId === browsers.activeViewId,
    );
  const codeBrowserContent = (
    shown: Presentation,
    browsers: CodeBrowserTabs | null,
    viewId: string | null,
  ) =>
    viewId === null
      ? (shown?.content ?? undefined)
      : browsers?.tabs.find((tab) => tab.adapter.descriptor.viewId === viewId);
  const currentCodeBrowsers = () => {
    const browsers = codeBrowsersRef.current;
    return browsers?.workspaceKey === currentWorkspaceKey() ? browsers : null;
  };
  const currentCodeTabs = (code: CodeModePresentation) =>
    codeModeTabs(
      code.getDockLayout(),
      currentCodeBrowsers()?.tabs.map((tab) => tab.adapter.descriptor.viewId) ??
        [],
      new Set(
        tabController
          ?.getSnapshot()
          .tabs.filter((tab) => tab.resource.kind === 'canvas')
          .map((tab) => tab.id),
      ),
      !!currentPresentation()?.content,
    );
  const openCodeBrowser = (content: EditorPaneContent) => {
    const shown = currentPresentation();
    if (!shown || !isCodePresentationActive() || !content.adapter.browser)
      return false;
    const previous = currentCodeBrowsers();
    const viewId = content.adapter.descriptor.viewId;
    observeContent(content);
    publishCodeBrowsers({
      workspaceKey: shown.workspaceKey,
      tabs: [...(previous?.tabs ?? []), content],
      activeViewId: viewId,
    });
    shown.codeMode?.selectView({ kind: 'browser', id: viewId });
    return true;
  };
  const selectCodeBrowser = (viewId: string | null) => {
    const shown = currentPresentation();
    if (!shown || !isCodePresentationActive()) return false;
    const selected =
      shown.content?.adapter.descriptor.viewId === viewId ? null : viewId;
    const browsers = currentCodeBrowsers();
    if (
      selected !== null &&
      !browsers?.tabs.some(
        (item) => item.adapter.descriptor.viewId === selected,
      )
    )
      return false;
    shown.codeMode?.selectView({ kind: 'browser', id: selected });
    if (browsers && selected !== browsers.activeViewId)
      publishCodeBrowsers({ ...browsers, activeViewId: selected });
    return true;
  };
  const closeCodeBrowser = (viewId: string) => {
    const browsers = currentCodeBrowsers();
    if (!browsers) return;
    const index = browsers.tabs.findIndex(
      (item) => item.adapter.descriptor.viewId === viewId,
    );
    const closed = browsers.tabs[index];
    if (!closed) return;
    const tabs = browsers.tabs.filter((item) => item !== closed);
    const codeMode = currentPresentation()?.codeMode;
    if (codeMode) {
      codeMode.closeView(
        { kind: 'browser', id: viewId },
        currentCodeTabs(codeMode),
      );
    }
    const neighbor = tabs[Math.min(index, tabs.length - 1)];
    const main = codeMode?.getMainView();
    const activeViewId =
      main?.kind === 'browser'
        ? main.id
        : browsers.activeViewId === viewId
          ? (neighbor?.adapter.descriptor.viewId ?? null)
          : browsers.activeViewId;
    publishCodeBrowsers({ ...browsers, tabs, activeViewId });
    subscriptions.current.get(viewId)?.();
    subscriptions.current.delete(viewId);
    closed.close();
  };
  const findCodeProjectBrowser = (project: CodeProjectReference) =>
    currentCodeBrowsers()?.tabs.find(
      ({ adapter }) =>
        !adapter.signal.aborted &&
        adapter.browser?.workspaceId === project.workspaceId &&
        sameCodeProjectPreview(adapter.browser.codeProject, project),
    );
  const mainProjectBrowser = (project: CodeProjectReference) => {
    const content = currentPresentation()?.content;
    return content &&
      !content.adapter.signal.aborted &&
      content.adapter.browser?.workspaceId === project.workspaceId &&
      sameCodeProjectPreview(content.adapter.browser.codeProject, project)
      ? content
      : undefined;
  };
  const openMainCodeProjectPreview = async (
    project: CodeProjectReference,
    binding: NonNullable<typeof projectPreviewOpener.current>,
    alreadyStarted?: true,
    signal?: AbortSignal,
    confirm?: () => Promise<boolean>,
  ) => {
    const revision = ++projectOpenRevision.current;
    const code = currentPresentation()?.codeMode;
    const activation = code?.getActivationRevision();
    const canFocus = () =>
      revision === projectOpenRevision.current &&
      projectPreviewOpener.current === binding &&
      currentPresentation()?.codeMode === code &&
      code?.getActivationRevision() === activation;
    let confirmed = false;
    const admit = confirm
      ? async () => {
          if (!canFocus() || !(await confirm()) || !canFocus()) return false;
          confirmed = true;
          return true;
        }
      : undefined;
    if (admit && mainProjectBrowser(project)) {
      if (!(await admit())) return false;
    } else if (admit) {
      await binding.open(project, alreadyStarted, signal, admit);
    } else if (alreadyStarted) {
      await binding.open(project, true, signal);
    } else {
      await binding.open(project);
    }
    signal?.throwIfAborted();
    if (!mainProjectBrowser(project)) return false;
    if (admit && !confirmed && !(await admit())) return false;
    if (canFocus()) selectCodeBrowser(null);
    return true;
  };
  const closeCodeProjectBrowser = (project: CodeProjectReference) => {
    const matching = currentCodeBrowsers()?.tabs.filter(({ adapter }) => {
      const browser = adapter.browser;
      return (
        browser?.workspaceId === project.workspaceId &&
        (project.previewRecipe || project.previewAttemptId
          ? sameCodeProjectPreview(browser.codeProject, project)
          : browser.codeProject?.id === project.id)
      );
    });
    for (const tab of matching ?? [])
      closeCodeBrowser(tab.adapter.descriptor.viewId);
  };
  const currentAnchor = () => {
    const tab = currentTab();
    return tab
      ? editorTabAnchor(tab)
      : (anchorSourceRef.current?.get() ?? null);
  };
  const currentMainAnchor = () => {
    const tab = currentTab();
    return tab ? mainViewAnchor(tab) : (anchorSourceRef.current?.get() ?? null);
  };
  const anchorFor = (paneId: string) =>
    paneId === 'main' ? currentMainAnchor() : currentAnchor();
  const isHere = (pane: EditorPane) => isAnchoredAt(pane, anchorFor(pane.id));
  const mainFocus = () => {
    const tab = currentTab();
    if (tab && isPanelSpace(tab.resource)) {
      const first = panesRef.current.find(
        (pane) => isPanelSpacePane(pane.id) && isHere(pane),
      );
      if (first?.activeViewId)
        space.focus(first.activeViewId, { awaitRegistration: true });
      return;
    }
    const resource = tab ? mainViewResource(tab) : undefined;
    space.focus(
      resource?.kind === 'browser' ? resource.contentViewId : 'main-canvas',
      { awaitRegistration: true },
    );
  };
  const currentPane = (paneId: string) =>
    panesRef.current.find((pane) => pane.id === paneId && isHere(pane));
  const currentPanelSpacePanes = () =>
    panesRef.current.filter(
      (pane) => isPanelSpacePane(pane.id) && isHere(pane),
    );
  const forget = (content: EditorPaneContent) => {
    const id = content.adapter.descriptor.viewId;
    if (borrowedMain.current?.viewId === id) borrowedMain.current.release();
    owners.current.delete(id);
    subscriptions.current.get(id)?.();
    subscriptions.current.delete(id);
    content.close();
  };
  const rememberSpaceContent = (content: EditorPaneContent) => {
    if (!isPanelSpace(currentTab()?.resource)) return;
    const workspaceKey = getWorkspaceKey();
    const view = recentViewOf(content.adapter, content.title);
    if (workspaceKey && view)
      tabsOwner?.controller.rememberView(workspaceKey, view);
  };
  const focusSpaceContent = (content: EditorPaneContent) => {
    rememberSpaceContent(content);
    space.focus(content.adapter.descriptor.viewId, { awaitRegistration: true });
  };

  const open = (
    content: EditorPaneContent,
    {
      drop,
      replace,
    }: {
      drop?: SpaceTabDrop;
      replace?: { anchor: string | null; viewId: string };
    } = {},
  ) => {
    const placement = drop?.kind === 'split' ? drop.placement : undefined;
    const { viewId, paneId, resource } = content.adapter.descriptor;
    // Spaces are off: nothing opens beside Main.
    if (!SPACES_ENABLED && paneId !== 'main') {
      content.close();
      return;
    }
    if (isPanelSpacePane(paneId) && !isPanelSpace(currentTab()?.resource)) {
      content.close();
      return;
    }
    if (owners.current.has(viewId))
      throw new Error(`Editor tab ${viewId} is already open`);
    // Content beside Main makes a split of what Main shows, unless a split is
    // already on screen; the split is a tab of its own, anchoring the pane.
    const opening = paneId !== 'main' ? currentTab() : undefined;
    if (
      opening &&
      (opening.resource.kind !== 'split' ||
        (isPanelSpace(opening.resource) && !isPanelSpacePane(paneId)))
    )
      tabsOwner?.controller.openSplit(
        mainViewResource(opening),
        'left',
        opening.title,
      );
    const pane = currentPane(paneId);
    const active = pane?.tabs.find(
      (tab) => tab.adapter.descriptor.viewId === pane.activeViewId,
    );
    const activeKind = active?.adapter.descriptor.resource.kind;
    if (
      replace &&
      (pane?.anchor !== replace.anchor ||
        pane?.activeViewId !== replace.viewId ||
        activeKind !== 'tools')
    ) {
      content.close();
      return;
    }
    // Legacy splits replace the view beside Main. Space tabs are independent
    // unless the action came from inside a specific New tab.
    const replaced =
      replace ||
      (paneId !== 'main' &&
        !isPanelSpacePane(paneId) &&
        (resource.kind !== 'tools' || activeKind === 'tools'))
        ? active
        : undefined;
    if (isPanelSpacePane(paneId)) {
      const paneCount = currentPanelSpacePanes().length + (pane ? 0 : 1);
      content.canvasLayers?.initialize(paneCount === 1);
    }
    if (replaced) forget(replaced);
    owners.current.set(viewId, content);
    observeContent(content);
    const preserveMaximize =
      layoutOwner.getSnapshot().maximizedPaneId === paneId &&
      (replaced || resource.kind === 'tools');
    if (!preserveMaximize) layoutOwner.restore();
    if (isPanelSpacePane(paneId)) focusSpaceContent(content);
    else if (preserveMaximize) space.focus(viewId, { awaitRegistration: true });
    else mainFocus();
    setPanes((previous) => {
      const pane = previous.find(
        (value) => value.id === paneId && isHere(value),
      );
      const previousTabs = pane?.tabs ?? [];
      let tabs = replaced
        ? previousTabs.map((tab) => (tab === replaced ? content : tab))
        : [...previousTabs, content];
      if (drop?.kind === 'strip') {
        tabs = previousTabs.filter((tab) => tab !== replaced);
        const index = tabs.findIndex(
          (tab) => tab.adapter.descriptor.viewId === drop.before,
        );
        tabs.splice(index < 0 ? tabs.length : index, 0, content);
      }
      const next: EditorPane = {
        ...(pane ? updatePaneTabs(pane, tabs, viewId) : {}),
        id: paneId,
        tabs,
        activeViewId: viewId,
        hidden: false,
        // The pane belongs to the split on screen (Main's own content to the
        // view it is).
        anchor: anchorFor(paneId),
      };
      return pane
        ? previous.map((value) => (value === pane ? next : value))
        : placement === 'left'
          ? [next, ...previous]
          : [...previous, next];
    });
    return viewId;
  };
  const getWorkspaceKey = () => {
    const snapshot = tabsOwner?.controller.getSnapshot();
    return (
      snapshot?.contextWorkspaceKey ?? snapshot?.contextWorkspaceId ?? undefined
    );
  };
  const getPaneWorkspaceKey = (
    pane: EditorPane,
    tabs = tabsOwner?.controller.getSnapshot().tabs,
  ) => {
    if (pane.anchor === null) return undefined;
    const tab = tabs?.find(
      (tab) =>
        pane.anchor === editorTabAnchor(tab) ||
        pane.anchor === mainViewAnchor(tab),
    );
    if (!tab) return undefined;
    return isPanelSpace(tab.resource)
      ? tabOwnerWorkspaceKey(tab)
      : contentWorkspaceKey(tab);
  };
  const currentWorkspaceTabs = () => {
    if (!tabsOwner) return [];
    const snapshot = tabsOwner.controller.getSnapshot();
    const workspaceKey = getWorkspaceKey();
    const tabs = snapshot.tabs.filter(
      (tab) => tabOwnerWorkspaceKey(tab) === workspaceKey,
    );
    const active = tabs.find((tab) => tab.id === snapshot.activeTabId);
    return active ? [active, ...tabs.filter((tab) => tab !== active)] : tabs;
  };
  const paneBelongsToTab = (pane: EditorPane, tab: EditorTab) =>
    pane.anchor ===
    (pane.id === 'main' ? mainViewAnchor(tab) : editorTabAnchor(tab));
  const showTabView = (tab: EditorTab, viewId: string) => {
    if (tab.id !== currentTab()?.id) tabsOwner?.controller.activate(tab.id);
    layoutOwner.restore();
    select(viewId);
  };
  const revealSpaceView = (viewId: string) => {
    const pane = panesRef.current.find((pane) =>
      pane.tabs.some(
        (content) =>
          content.adapter.descriptor.viewId === viewId &&
          !content.adapter.signal.aborted,
      ),
    );
    const tab =
      pane && currentWorkspaceTabs().find((tab) => paneBelongsToTab(pane, tab));
    if (!tab) return false;
    showTabView(tab, viewId);
    return true;
  };
  const focusBrowserSpace = (
    matches: (adapter: EditorContentAdapter) => boolean,
    { single = false }: { single?: boolean } = {},
  ) => {
    for (const tab of currentWorkspaceTabs()) {
      if (single && !isPanelSpace(tab.resource)) continue;
      const panes = panesRef.current.filter(
        (pane) =>
          paneBelongsToTab(pane, tab) && (!single || isPanelSpacePane(pane.id)),
      );
      if (single && (panes.length !== 1 || panes[0]?.tabs.length !== 1))
        continue;
      const content = panes
        .flatMap((pane) => pane.tabs)
        .find(
          ({ adapter }) =>
            !!adapter.browser && !adapter.signal.aborted && matches(adapter),
        );
      if (content) {
        showTabView(tab, content.adapter.descriptor.viewId);
        return content;
      }
    }
    return null;
  };
  const openSpaceViews = (
    build: (
      primary: Extract<EditorViewResource, { kind: 'canvas' }>,
    ) => readonly EditorPaneContent[] | null,
    title?: string,
  ) => {
    if (!SPACES_ENABLED || !tabsOwner) return false;
    const snapshot = tabsOwner.controller.getSnapshot();
    const workspaceKey =
      snapshot.contextWorkspaceKey ?? snapshot.contextWorkspaceId;
    const active = snapshot.tabs.find((tab) => tab.id === snapshot.activeTabId);
    const view = active ? mainViewResource(active) : undefined;
    const primary =
      view?.kind === 'canvas'
        ? view
        : snapshot.tabs
            .map(mainViewResource)
            .find(
              (resource) =>
                resource.kind === 'canvas' &&
                editorTabWorkspaceKey(resource) === workspaceKey,
            );
    if (primary?.kind !== 'canvas') return false;
    const views = build(primary);
    if (!views) return false;
    // A Space opened as a split already has both destinations, even though
    // its tabs are installed one at a time below.
    const paneCount = new Set(
      views.map(({ adapter }) => adapter.descriptor.paneId),
    ).size;
    for (const content of views)
      content.canvasLayers?.initialize(paneCount === 1);
    const main = mainCanvasSession.read();
    const session = main?.space === space ? main.session : undefined;
    const primaryView =
      !isPanelSpace(active?.resource) &&
      view?.kind === 'canvas' &&
      layoutOwner.getSnapshot().maximizedPaneId !== 'side' &&
      session?.binding.isCurrent() &&
      session.binding.state.rendererStatus.getState().status.kind !== 'fatal' &&
      session.descriptor.resource.key === editorTabWorkspaceKey(primary) &&
      session.binding.state.scene.getState().graph ===
        session.document.getPage(primary.pageId)?.sceneGraph
        ? findSpaceCanvasTab(views, primary)
        : undefined;
    const tab = tabsOwner.controller.openSpace(primary, title);
    if (session && primaryView?.bindCanvasSession) {
      // The Space owns the tab and its saved view state. Main supplies the
      // live session until navigation or a page change needs it back.
      const { descriptor, signal } = primaryView.adapter;
      const { viewId } = descriptor;
      const detachSession = primaryView.bindCanvasSession(session);
      const unregister = space.register({
        ...session.content,
        descriptor,
        signal,
        release() {},
      });
      const release = () => {
        unsubscribeTab();
        unsubscribePage();
        session.signal.removeEventListener('abort', release);
        borrowedMain.current = null;
        setBorrowedMainId(null);
        detachSession();
        unregister();
      };
      const unsubscribeTab = tabsOwner.controller.subscribe(() => {
        if (tabsOwner.controller.getSnapshot().activeTabId !== tab.id)
          release();
      });
      const unsubscribePage = session.binding.state.page.subscribe((next) => {
        if (next.activePageId !== primary.pageId) release();
      });
      session.signal.addEventListener('abort', release, { once: true });
      borrowedMain.current = { viewId, release };
      setBorrowedMainId(viewId);
    }
    if (!views.length) initializeSpace();
    else for (const content of views) open(content);
    return true;
  };
  const openBrowserSpace = (content: EditorPaneContent) => {
    if (!SPACES_ENABLED) {
      content.close();
      return false;
    }
    return openSpaceViews(() => [content], content.title || 'Browser');
  };
  const getBrowserOpenTarget = (placement: BrowserOpenPlacement = 'right') => {
    if (isCodePresentationActive())
      return { paneId: 'presentation', open: openCodeBrowser };
    if (placement === 'new-space' || !isPanelSpace(currentTab()?.resource))
      return { paneId: FIRST_PANEL_SPACE_PANE, open: openBrowserSpace };

    const targetAnchor = currentAnchor();
    const panes: { id: string }[] = [...currentPanelSpacePanes()];
    const existing = panes.length;
    const index =
      placement === 'left' ? 0 : placement === 'right-bottom' ? 2 : 1;
    while (panes.length <= index)
      panes.push({ id: nextPanelSpacePane(panes)! });

    const paneId = panes[index]!.id;
    return {
      paneId,
      open(content: EditorPaneContent) {
        if (currentAnchor() !== targetAnchor) return false;
        for (const { id } of panes.slice(existing, index))
          open(createToolsContent(id));
        return !!open(content);
      },
    };
  };
  const openViewBeside = ({
    create,
    matches,
    primaryMatches,
    side = 'right',
  }: {
    create(pane: PanelSpacePaneId): EditorPaneContent | null;
    matches?(adapter: EditorContentAdapter): boolean;
    primaryMatches?(
      primary: Extract<EditorViewResource, { kind: 'canvas' }>,
    ): boolean;
    side?: SplitSide;
  }) => {
    if (!tabsOwner) return false;
    if (isPanelSpace(currentTab()?.resource)) {
      const panes = currentPanelSpacePanes();
      const existing = panes
        .flatMap((pane) => pane.tabs)
        .find(({ adapter }) => matches?.(adapter));
      if (existing) {
        select(existing.adapter.descriptor.viewId);
        return true;
      }
      const focused = focusedSpacePane();
      const empty = panes.find(
        (pane) =>
          pane !== focused &&
          pane.tabs.length === 1 &&
          pane.tabs[0]?.adapter.descriptor.resource.kind === 'tools',
      );
      const focusedIndex = focused ? panes.indexOf(focused) : -1;
      const beside = panes[focusedIndex + 1] ?? panes[focusedIndex - 1];
      const pane = empty?.id ?? nextPanelSpacePane(panes) ?? beside?.id;
      if (!pane || !isPanelSpacePane(pane)) return false;
      const content = create(pane);
      if (!content) return false;
      open(content);
      return true;
    }
    return openSpaceViews((primary) => {
      const same = primaryMatches?.(primary) ?? false;
      const left = FIRST_PANEL_SPACE_PANE;
      const right = SECOND_PANEL_SPACE_PANE;
      const beside = side === 'left' ? left : right;
      const other = side === 'left' ? right : left;
      const name =
        tabsOwner.controller
          .getSnapshot()
          .tabs.find((tab) => sameViewResource(tab.resource, primary))?.title ??
        'Page';
      const canvas = tabsOwner.createCanvas(
        primary.workspaceId,
        primary.pageId,
        name,
        primary.reference,
        same ? beside : other,
      );
      if (!canvas) return null;
      const second = same ? createToolsContent(other) : create(beside);
      if (!second) {
        canvas.close();
        return null;
      }
      return canvas.adapter.descriptor.paneId === left
        ? [canvas, second]
        : [second, canvas];
    });
  };
  const openCanvasBeside = (
    target: Pick<
      CanvasResourceDescriptor,
      'workspaceId' | 'pageId' | 'reference'
    >,
    title: string,
    side?: SplitSide,
  ) => {
    const key = target.reference
      ? storedWorkspaceRefKey(target.reference)
      : target.workspaceId;
    const matchesPage = (page: typeof target) =>
      (page.reference
        ? storedWorkspaceRefKey(page.reference)
        : page.workspaceId) === key &&
      (target.pageId === undefined || target.pageId === page.pageId);
    return openViewBeside({
      side,
      primaryMatches: matchesPage,
      matches: ({ descriptor, signal }) =>
        !signal.aborted &&
        descriptor.resource.kind === 'canvas' &&
        matchesPage(descriptor.resource as CanvasResourceDescriptor),
      create: (pane) =>
        tabsOwner?.createCanvas(
          target.workspaceId,
          target.pageId,
          title,
          target.reference,
          pane,
        ) ?? null,
    });
  };
  const addSpacePane = () => {
    if (!isPanelSpace(currentTab()?.resource)) return;
    const id = nextPanelSpacePane(currentPanelSpacePanes());
    if (id) open(createToolsContent(id));
  };
  const spaceSplitPane = (placement: SpaceSplitPlacement) => {
    if (!isPanelSpace(currentTab()?.resource)) return;
    const panes = currentPanelSpacePanes();
    if (panes.length !== (placement === 'below' ? 2 : 1)) return;
    return nextPanelSpacePane(panes);
  };
  const initializeSpace = () => {
    const panes = currentPanelSpacePanes();
    if (panes.length === 0) {
      addSpacePane();
      addSpacePane();
    }
    if (!panes.some((pane) => pane.activeViewId === space.getFocusedViewId())) {
      const anchor = currentAnchor();
      const saved = anchor && focusedSpacePanes.current.get(anchor);
      const pane = panes.find((pane) => pane.id === saved && !pane.hidden);
      if (pane?.activeViewId)
        space.focus(pane.activeViewId, { awaitRegistration: true });
      else mainFocus();
    }
  };
  const addSpaceTab = (paneId: string) => {
    if (isPanelSpacePane(paneId) && currentPane(paneId))
      open(createToolsContent(paneId));
  };
  const focusedSpacePane = () => {
    if (!isPanelSpace(currentTab()?.resource)) return;
    const panes = currentPanelSpacePanes();
    const focusedId = space.getFocusedViewId();
    return panes.find((pane) => pane.activeViewId === focusedId) ?? panes[0];
  };
  const activateMain = () => {
    if (layoutOwner.getSnapshot().maximizedPaneId !== null)
      layoutOwner.maximize('main');
    mainFocus();
  };
  const select = (viewId: string) => {
    const content = owners.current.get(viewId);
    if (!content || content.adapter.signal.aborted) return;
    if (layoutOwner.getSnapshot().maximizedPaneId !== null)
      layoutOwner.maximize(content.adapter.descriptor.paneId);
    setPanes((previous) =>
      previous.map((pane) =>
        pane.tabs.includes(content)
          ? { ...updatePaneTabs(pane, pane.tabs, viewId), hidden: false }
          : pane,
      ),
    );
    if (isPanelSpacePane(content.adapter.descriptor.paneId))
      focusSpaceContent(content);
    else if (
      content.adapter.descriptor.resource.kind === 'tools' &&
      layoutOwner.getSnapshot().maximizedPaneId === null
    )
      mainFocus();
    else space.focus(viewId, { awaitRegistration: true });
  };
  const close = (viewId?: string, preserveSpace = true) => {
    const id = viewId ?? currentPane('side')?.activeViewId;
    if (!id) return;
    const content = owners.current.get(id);
    if (!content) return;
    const owningPane = panesRef.current.find((pane) =>
      pane.tabs.includes(content),
    );
    const spacePane =
      owningPane && isPanelSpacePane(owningPane.id) && isHere(owningPane);
    const wasFocused = space.getFocusedViewId() === id;
    if (
      owningPane?.tabs.length === 1 &&
      !owningPane.hidden &&
      isHere(owningPane)
    )
      layoutOwner.restore();
    if (wasFocused && !spacePane) {
      const pane = panesRef.current.find((value) =>
        value.tabs.includes(content),
      );
      const siblings = pane?.tabs.filter((tab) => tab !== content) ?? [];
      const replacement =
        pane &&
        paneTabAfterLeaving(
          pane,
          siblings,
          siblings[Math.min(pane.tabs.indexOf(content), siblings.length - 1)],
        );
      if (replacement && layoutOwner.getSnapshot().maximizedPaneId === pane?.id)
        space.focus(replacement, {
          awaitRegistration: true,
        });
      else mainFocus();
    }
    forget(content);
    setPanes((previous) =>
      previous
        .map((pane) => {
          if (!pane.tabs.includes(content)) return pane;
          const index = pane.tabs.indexOf(content);
          const tabs = pane.tabs.filter((tab) => tab !== content);
          return updatePaneTabs(
            pane,
            tabs,
            pane.activeViewId === id
              ? paneTabAfterLeaving(
                  pane,
                  tabs,
                  tabs[Math.min(index, tabs.length - 1)],
                )
              : pane.activeViewId,
          );
        })
        .filter((pane) => pane.tabs.length > 0),
    );
    if (spacePane && preserveSpace && wasFocused) {
      const next =
        currentPane(owningPane.id)?.activeViewId ??
        currentPanelSpacePanes()[0]?.activeViewId;
      if (next) space.focus(next, { awaitRegistration: true });
    }
  };
  const dockSpaceTab = (viewId: string, target: SpaceTabDrop) => {
    const here = currentPanelSpacePanes();
    const content = owners.current.get(viewId);
    if (!content) return;
    const placement = target.kind === 'split' ? target.placement : undefined;
    const paneId =
      target.kind === 'split'
        ? spaceSplitPane(target.placement)
        : target.paneId;
    const beforeId = target.kind === 'strip' ? target.before : undefined;
    const from = here.find((pane) => pane.tabs.includes(content));
    const to = placement ? undefined : here.find((pane) => pane.id === paneId);
    if (!paneId || !from || (!to && !placement)) return;
    if (from === to && (target.kind === 'pane' || beforeId === viewId)) {
      select(viewId);
      return viewId;
    }
    const page = canvasPageResource(content.adapter.descriptor.resource);
    const existing =
      to && to !== from && page && findSpaceCanvasTab(to.tabs, page);
    if (existing) {
      const destination = existing.adapter.descriptor.viewId;
      close(viewId);
      select(destination);
      return destination;
    }
    const tabs = (to?.tabs ?? []).filter((tab) => tab !== content);
    const position = tabs.findIndex(
      (tab) => tab.adapter.descriptor.viewId === beforeId,
    );
    tabs.splice(position < 0 ? tabs.length : position, 0, content);
    const remaining = from.tabs.filter((tab) => tab !== content);
    if (placement && !remaining.length) {
      const picker = createToolsContent(from.id);
      owners.current.set(picker.adapter.descriptor.viewId, picker);
      observeContent(picker);
      remaining.push(picker);
    }
    setPanes((previous) => {
      const next = previous.map((pane) => {
        if (pane === to) return updatePaneTabs(pane, tabs, viewId);
        if (pane === from)
          return updatePaneTabs(
            pane,
            remaining,
            pane.activeViewId === viewId
              ? paneTabAfterLeaving(pane, remaining, remaining[0])
              : pane.activeViewId,
          );
        return pane;
      });
      if (!placement) return next.filter((pane) => pane.tabs.length > 0);
      const added: EditorPane = {
        id: paneId,
        tabs,
        activeViewId: viewId,
        hidden: false,
        anchor: currentAnchor(),
      };
      return placement === 'left' ? [added, ...next] : [...next, added];
    });
    focusSpaceContent(content);
    return viewId;
  };
  const hide = (paneId = 'side') => {
    if (layoutOwner.getSnapshot().maximizedPaneId !== null)
      layoutOwner.restore();
    mainFocus();
    setPanes((previous) =>
      previous.map((pane) =>
        pane.id === paneId && isHere(pane) ? { ...pane, hidden: true } : pane,
      ),
    );
  };
  const show = (paneId = 'side') => {
    if (!currentPane(paneId)) {
      open(createToolsContent(paneId));
      return;
    }
    setPanes((previous) =>
      previous.map((pane) =>
        pane.id === paneId && isHere(pane) ? { ...pane, hidden: false } : pane,
      ),
    );
  };
  const publishOutlet = useCallback(
    (paneId: string, outlet: HTMLElement | null) =>
      setOutlets((previous) => {
        if ((previous.get(paneId) ?? null) === outlet) return previous;
        const next = new Map(previous);
        if (outlet) next.set(paneId, outlet);
        else next.delete(paneId);
        return next;
      }),
    [],
  );
  /**
   * The editor below says where the space is (Main's page) by registering a
   * source once; the space reads it as an external store. Leaving a pane's
   * anchor takes the keyboard back to Main, since the pane it was in is no
   * longer on screen.
   */
  const registerAnchor = (source: EditorSpaceAnchorSource) => {
    if (source.upgrade) {
      const upgrade = source.upgrade;
      const upgraded = panesRef.current.map((pane) =>
        pane.anchor === null ? pane : { ...pane, anchor: upgrade(pane.anchor) },
      );
      if (
        upgraded.some(
          (pane, index) => pane.anchor !== panesRef.current[index]?.anchor,
        )
      ) {
        panesRef.current = upgraded;
        setPanesState(upgraded);
        getPersistenceOwner().request();
      }
    }
    anchorSourceRef.current = source;
    setAnchorSource(source);
    // Pre-anchor saved panes belong to the first restored main tab. Give them
    // that ownership once, so a later close or switch cannot leak the split —
    // with a strip, as a split of that tab, once the strip has one.
    const adoptPreAnchorPanes = () => {
      if (!panesRef.current.some((pane) => pane.anchor === null)) return;
      if (tabsOwner && !currentTab()) return;
      const restoring = currentTab();
      const besideMain = panesRef.current.some(
        (pane) => pane.anchor === null && pane.id !== 'main',
      );
      if (
        SPACES_ENABLED &&
        besideMain &&
        restoring &&
        restoring.resource.kind !== 'split'
      )
        tabsOwner?.controller.openSplit(
          mainViewResource(restoring),
          'left',
          restoring.title,
        );
      const restoredAnchor = currentAnchor();
      if (restoredAnchor)
        setPanes((previous) =>
          previous.map((pane) =>
            pane.anchor === null
              ? { ...pane, anchor: anchorFor(pane.id) ?? restoredAnchor }
              : pane,
          ),
        );
    };
    adoptPreAnchorPanes();
    // A pane whose anchor is gone can never come back on screen: close its
    // content rather than keep it alive, and persisted, forever.
    const closeOrphans = () => {
      layoutOwner.prunePanelSpaces(source.exists);
      for (const anchor of focusedSpacePanes.current.keys())
        if (!source.exists(anchor)) focusedSpacePanes.current.delete(anchor);
      const orphans = panesRef.current.filter(
        (pane) => pane.anchor !== null && !source.exists(pane.anchor),
      );
      if (orphans.length === 0) return;
      const focusedId = space.getFocusedViewId();
      for (const pane of orphans)
        for (const tab of pane.tabs) {
          const id = tab.adapter.descriptor.viewId;
          if (id === focusedId)
            space.focus('main-canvas', { awaitRegistration: true });
          forget(tab);
        }
      if (
        orphans.some(
          (pane) => pane.id === layoutOwner.getSnapshot().maximizedPaneId,
        )
      )
        layoutOwner.restore();
      panesRef.current = panesRef.current.filter(
        (pane) => !orphans.includes(pane),
      );
      setPanesState(panesRef.current);
      getPersistenceOwner().request();
    };
    closeOrphans();
    let previous = source.get();
    const release = source.subscribe(() => {
      adoptPreAnchorPanes();
      closeOrphans();
      const here = currentAnchor();
      if (here === previous) return;
      previous = here;
      const focusedId = space.getFocusedViewId();
      const owner = panesRef.current.find((pane) =>
        pane.tabs.some((tab) => tab.adapter.descriptor.viewId === focusedId),
      );
      if (owner && !isHere(owner))
        space.focus('main-canvas', { awaitRegistration: true });
      // A maximize is a state of the split it was made in; carried to
      // another page it would hide that page's own split on the way back.
      layoutOwner.restore();
    });
    return () => {
      release();
      if (anchorSourceRef.current !== source) return;
      anchorSourceRef.current = null;
      setAnchorSource(null);
    };
  };
  const publishWorkArea = useCallback(
    (area: WorkArea) =>
      setWorkArea((previous) =>
        previous.x === area.x &&
        previous.y === area.y &&
        previous.width === area.width &&
        previous.height === area.height
          ? previous
          : area,
      ),
    [],
  );
  const closeOwned = (ownedAnchor: string) => {
    const ids = panesRef.current
      .filter((pane) => pane.anchor === ownedAnchor)
      .flatMap((pane) => pane.tabs.map((tab) => tab.adapter.descriptor.viewId));
    for (const id of ids) close(id, false);
  };
  useMountEffect(() => {
    if (tabsOwner && expiredPreviewSpaces.size) {
      const expired = tabsOwner.controller
        .getSnapshot()
        .tabs.filter(
          (tab) =>
            isPanelSpace(tab.resource) &&
            expiredPreviewSpaces.has(editorTabAnchor(tab)),
        );
      if (expired.length) {
        tabsOwner.controller.close(expired.map((tab) => tab.id));
        for (const tab of expired) closeOwned(editorTabAnchor(tab));
      }
    }
    const owner = getPersistenceOwner();
    const generation = ++lifetime.current;
    for (const content of owners.current.values()) observeContent(content);
    for (const content of codeBrowsersRef.current?.tabs ?? [])
      observeContent(content);
    const maximizeId = layoutOwner.getSnapshot().maximizedPaneId;
    const maximized = panesRef.current.find(
      (pane) => pane.id === maximizeId && !pane.hidden,
    );
    if (maximizeId === 'main') mainFocus();
    else {
      if (maximizeId && !maximized) layoutOwner.restore();
      if (maximized?.activeViewId)
        space.focus(maximized.activeViewId, { awaitRegistration: true });
    }
    const releaseLayout = layoutOwner.subscribe(checkpoint);
    const releaseFocus = space.subscribe(() => {
      const tab = currentTab();
      if (!tab || !isPanelSpace(tab.resource)) return;
      const focused = space.getFocusedViewId();
      const pane =
        focused &&
        currentPanelSpacePanes().find(
          (pane) => !pane.hidden && pane.activeViewId === focused,
        );
      if (!pane) return;
      const anchor = editorTabAnchor(tab);
      if (focusedSpacePanes.current.get(anchor) === pane.id) return;
      focusedSpacePanes.current.set(anchor, pane.id);
      checkpoint();
    });
    const releaseBrowserWorkspace = tabController?.subscribe(() => {
      const browsers = codeBrowsersRef.current;
      if (browsers && browsers.workspaceKey !== currentWorkspaceKey())
        releaseCodeBrowsers();
    });
    window.addEventListener('pagehide', owner.flush);
    return () => {
      owner.flush();
      releaseLayout();
      releaseFocus();
      releaseBrowserWorkspace?.();
      window.removeEventListener('pagehide', owner.flush);
      for (const release of subscriptions.current.values()) release();
      subscriptions.current.clear();
      // React may replay a mount cleanup. Terminal request close belongs to the actual lifetime.
      queueMicrotask(() => {
        if (lifetime.current !== generation) return;
        borrowedMain.current?.release();
        owner.dispose();
        for (const content of owners.current.values()) content.close();
        owners.current.clear();
        for (const browser of codeBrowsersRef.current?.tabs ?? [])
          browser.close();
        codeBrowsersRef.current = null;
      });
    };
  });
  const sidePane = panes.find(
    (pane) => pane.id === 'side' && isAnchoredAt(pane, anchor),
  );
  const panelSpace = isPanelSpace(activeTab?.resource)
    ? panes.filter(
        (pane) => isPanelSpacePane(pane.id) && isAnchoredAt(pane, anchor),
      )
    : null;
  const mainContent =
    panes.find((pane) => pane.id === 'main' && isAnchoredAt(pane, mainAnchor))
      ?.tabs[0] ?? null;
  // An active split always shows its second half: its content, or the picker.
  const sidePaneVisible =
    panelSpace === null && (sidePane ? !sidePane.hidden : splitActive);
  const sidePaneShown = sidePaneVisible && layout.maximizedPaneId !== 'main';
  const side =
    sidePane && sidePaneShown
      ? (sidePane.tabs.find(
          (tab) => tab.adapter.descriptor.viewId === sidePane.activeViewId,
        ) ?? null)
      : null;
  const maximize = (paneId = 'side') => {
    const pane = currentPane(paneId);
    if (
      !pane ||
      pane.hidden ||
      !isAnchoredAt(pane, anchor) ||
      !pane.activeViewId
    )
      return;
    layoutOwner.maximize(paneId);
    space.focus(pane.activeViewId, { awaitRegistration: true });
  };
  const getVisiblePaneContents = () => {
    const maximized = layoutOwner.getSnapshot().maximizedPaneId;
    const inPanelSpace = isPanelSpace(currentTab()?.resource);
    return panesRef.current.flatMap((pane) =>
      !pane.hidden &&
      isPanelSpacePane(pane.id) === inPanelSpace &&
      isHere(pane) &&
      (maximized === null || maximized === pane.id)
        ? pane.tabs.filter(
            (tab) => tab.adapter.descriptor.viewId === pane.activeViewId,
          )
        : [],
    );
  };
  // Render from the subscribed snapshot. The imperative reader above is for
  // callbacks that need a value newer than the current React render.
  const renderWorkspaceKey =
    tabSnapshot?.contextWorkspaceKey ??
    tabSnapshot?.contextWorkspaceId ??
    (activeTab ? contentWorkspaceKey(activeTab) : undefined);
  const activePresentation =
    presentation?.workspaceKey === renderWorkspaceKey
      ? presentation
      : undefined;
  const codeDock = useSyncExternalStore(
    activePresentation?.codeMode?.subscribe ?? noAnchorSubscribe,
    activePresentation?.codeMode?.getDockLayout ?? NO_ANCHOR,
  );
  const workspaceBrowsers =
    activePresentation &&
    codeBrowsers?.workspaceKey === activePresentation.workspaceKey
      ? codeBrowsers
      : null;
  const codeBrowserFor = (view: CodeModeTab | undefined) =>
    view?.kind === 'browser'
      ? codeBrowserContent(activePresentation, workspaceBrowsers, view.id)
      : undefined;
  const codeAppBrowser = codeBrowserFor(codeDock?.views?.app);
  const codeCanvasBrowser = codeBrowserFor(codeDock?.views?.canvas);
  const codeMain = activePresentation?.codeMode?.getMainScreen();
  const selectedCodeBrowser = codeDock?.views
    ? codeMain === 'canvas'
      ? codeCanvasBrowser
      : codeAppBrowser
    : activeCodeBrowser(workspaceBrowsers);
  return {
    mainContent,
    presentation: activePresentation,
    codeBrowserTabs: workspaceBrowsers?.tabs ?? [],
    getCodeBrowserIds: () =>
      currentCodeBrowsers()?.tabs.map((tab) => tab.adapter.descriptor.viewId) ??
      [],
    selectedCodeBrowser,
    codeAppBrowser,
    codeCanvasBrowser,
    isCodePresentationActive,
    getCodeActivationRevision: () =>
      currentPresentation()?.codeMode?.getActivationRevision(),
    openCodeBrowserAddress(url: string, focusFallback?: () => boolean) {
      if (!isCodePresentationActive() || !tabsOwner) return false;
      const existing = currentCodeBrowsers()?.tabs.find(
        ({ adapter }) =>
          !adapter.signal.aborted && browserMatchesAddress(adapter, url),
      );
      if (existing)
        return selectCodeBrowser(existing.adapter.descriptor.viewId);
      if (focusFallback?.()) return true;
      const workspaceId = tabController?.getSnapshot().contextWorkspaceId;
      if (!workspaceId) return false;
      const target = getBrowserOpenTarget();
      const content = tabsOwner.createBrowser(target.paneId, url, workspaceId);
      if (!content) return false;
      if (target.open(content)) return true;
      content.close();
      return false;
    },
    bindCodeProjectPreview(
      open: (
        project: CodeProjectReference,
        alreadyStarted?: true,
        signal?: AbortSignal,
        confirm?: () => Promise<boolean>,
      ) => Promise<void>,
      isMain: (project: CodeProjectReference) => boolean,
      close?: () => void,
      workspaceKey = currentWorkspaceKey(),
    ) {
      const binding = { workspaceKey, open, isMain, close };
      projectPreviewOpener.current = binding;
      return () => {
        if (projectPreviewOpener.current === binding)
          projectPreviewOpener.current = null;
      };
    },
    async openCodeProjectPreview(
      project: CodeProjectReference,
      main?: boolean,
      alreadyStarted?: true,
      signal?: AbortSignal,
      confirm?: () => Promise<boolean>,
    ) {
      signal?.throwIfAborted();
      const binding = projectPreviewOpener.current;
      const shown = currentPresentation();
      if (
        !binding ||
        !tabsOwner ||
        !shown ||
        binding.workspaceKey !== currentWorkspaceKey() ||
        tabsOwner.controller.getSnapshot().contextWorkspaceId !==
          project.workspaceId
      )
        return false;
      if (main ?? binding.isMain(project)) {
        const opened = await openMainCodeProjectPreview(
          project,
          binding,
          alreadyStarted,
          signal,
          confirm,
        );
        if (opened) closeCodeProjectBrowser(project);
        return opened;
      }
      if (confirm) {
        const code = shown.codeMode;
        const activation = code?.getActivationRevision();
        if (
          !(await confirm()) ||
          signal?.aborted ||
          currentPresentation()?.codeMode !== code ||
          code?.getActivationRevision() !== activation
        )
          return false;
      }
      const existing = findCodeProjectBrowser(project);
      if (existing)
        return selectCodeBrowser(existing.adapter.descriptor.viewId);
      const content = tabsOwner.createBrowser(
        'presentation',
        null,
        project.workspaceId,
        project,
      );
      if (!content) return false;
      if (!openCodeBrowser(content)) {
        content.close();
        return false;
      }
      return true;
    },
    getCodeProjectPreview: (project: CodeProjectReference) =>
      mainProjectBrowser(project) ?? findCodeProjectBrowser(project),
    closeMainCodeProjectPreview: () => projectPreviewOpener.current?.close?.(),
    closeCodeProjectBrowser,
    selectCodeBrowser,
    closeCodeBrowser,
    present,
    /** Acquired content in one logical document, including its transient presentation. */
    getContents: (workspaceKey = currentWorkspaceKey()) => {
      const tabs = tabsOwner?.controller.getSnapshot().tabs;
      const content = panesRef.current.flatMap((pane) => {
        const belongs =
          !workspaceKey ||
          pane.anchor?.startsWith(`page:${workspaceKey}:`) ||
          getPaneWorkspaceKey(pane, tabs) === workspaceKey;
        return belongs ? pane.tabs : [];
      });
      const shown = presentationRef.current;
      if (shown && (!workspaceKey || shown.workspaceKey === workspaceKey)) {
        if (shown.content) content.push(shown.content);
        const browsers = codeBrowsersRef.current;
        if (browsers && browsers.workspaceKey === shown.workspaceKey)
          content.push(...browsers.tabs);
      }
      return [
        ...new Map(
          content.map((item) => [item.adapter.descriptor.viewId, item]),
        ).values(),
      ];
    },
    // Code borrows the underlying Design pane without writing its saved navigation.
    getVisiblePaneContents,
    getPresentedContent: () => {
      const shown = currentPresentation();
      if (!shown) return null;
      const browsers = currentCodeBrowsers();
      const codeMode = shown.codeMode;
      if (!codeMode) return activeCodeBrowser(browsers) ?? shown.content;
      const main = codeMode.getMainView();
      return main.kind === 'browser'
        ? (codeBrowserContent(shown, browsers, main.id) ?? null)
        : null;
    },
    getVisibleContents: () => {
      const shown = presentationRef.current;
      if (!shown) return getVisiblePaneContents();
      if (shown.workspaceKey !== currentWorkspaceKey()) return [];
      const browsers = currentCodeBrowsers();
      const code = shown.codeMode;
      const visible = code
        ? (['app', 'canvas'] as const).flatMap((screen) => {
            if (!code.isScreenVisible(screen)) return [];
            const view = code.getScreenView(screen);
            const content =
              view.kind === 'browser'
                ? codeBrowserContent(shown, browsers, view.id)
                : undefined;
            return content ? [content] : [];
          })
        : [activeCodeBrowser(browsers) ?? shown.content].filter(
            (content): content is EditorPaneContent =>
              !!content && (shown.isVisible?.() ?? true),
          );
      if (
        isPanelSpace(currentTab()?.resource) &&
        (shown.isSpaceVisible?.() ?? true)
      )
        visible.push(
          ...getVisiblePaneContents().filter((item) => item !== shown.content),
        );
      return visible;
    },
    getMainCanvasViewId,
    borrowedMainId,
    mainFocus,
    closeOwned,
    getPaneForAnchor: (ownedAnchor: string) =>
      panes.find((pane) => pane.id === 'side' && pane.anchor === ownedAnchor),
    persistenceEnabled: storage !== null,
    /** Whether panes belong to the tabs of a strip rather than to Main's page. */
    tabsOwned: tabsOwner !== null,
    getPanes: () => panesRef.current,
    getWorkspaceKey,
    getPaneWorkspaceKey,
    getAnchor: currentAnchor,
    getMainAnchor: currentMainAnchor,
    checkpoint,
    getMainViewState: (key: string) => mainViews.current.get(key),
    saveMainViewState: (key: string, viewState: unknown) => {
      mainViews.current.set(key, viewState);
      checkpoint();
    },
    resourceBudgets,
    maximize,
    restore: layoutOwner.restore,
    side,
    sidePane,
    sidePaneVisible,
    sidePaneShown,
    anchor,
    mainAnchor,
    mainSide,
    splitActive,
    registerAnchor,
    layout,
    layoutOwner,
    panes,
    panelSpace,
    panelSpaceSplit:
      anchor === null ? undefined : layout.panelSpaceSplits?.[anchor],
    initializeSpace,
    addSpacePane,
    spaceSplitPane,
    addSpaceTab,
    closeSpacePaneTab: (viewId = focusedSpacePane()?.activeViewId) => {
      const active = currentTab();
      if (!viewId || !active || !isPanelSpace(active.resource)) return;
      const tabs = currentPanelSpacePanes().flatMap((pane) => pane.tabs);
      if (!tabs.some((tab) => tab.adapter.descriptor.viewId === viewId)) return;
      // Closing the last tab also requires navigating the outer tab strip.
      if (tabs.length === 1) return active.id;
      close(viewId);
    },
    dockSpaceTab,
    outlets,
    open,
    focusBrowserSpace,
    revealSpaceView,
    openEmptySpace: () => openSpaceViews(() => []),
    openBrowserSpace,
    getBrowserOpenTarget,
    openCanvasBeside,
    openViewBeside,
    activateMain,
    select,
    close,
    hide,
    show,
    focus: space.focus,
    space,
    workArea,
    publishWorkArea,
    publishOutlet,
  };
}
const Context = createContext<ReturnType<typeof useOwnedEditorSpace> | null>(
  null,
);

function PanePresentation({
  active,
  outlet,
  defer,
  children,
}: {
  active: boolean;
  outlet: HTMLElement | null;
  defer: boolean;
  children: ReactNode;
}) {
  // A restored Space can outlive the route that supplies its document.
  // Open its views after that route has mounted the panes, then retain them
  // as the reader switches tabs or moves views to another pane.
  const canPresent = active && outlet !== null;
  const [started, setStarted] = useState(!defer || canPresent);
  if (!started && canPresent) setStarted(true);
  return started ? (
    <ContentContext value={{ active, outlet, movable: defer }}>
      {children}
    </ContentContext>
  ) : null;
}

/** Compose above Main navigation; standalone editors may supply their own command space. */
export function EditorSpaceProvider({
  space: supplied,
  children,
  persistence,
}: {
  persistence?: EditorSpacePersistence;
  space?: ReturnType<typeof createEditorSpace>;
  children: ReactNode;
}) {
  const [owned] = useState(createEditorSpace);
  const value = useOwnedEditorSpace(supplied ?? owned, persistence);
  const presented = value.presentation?.content;
  const codeApp = value.presentation?.codeMode
    ? value.codeAppBrowser
    : (value.selectedCodeBrowser ?? presented);
  const codeCanvas = value.codeCanvasBrowser;
  const projectActive =
    !!presented && (presented === codeApp || presented === codeCanvas);
  const codeOutlet = value.outlets.get('presentation') ?? null;
  const alternateOutlet = value.outlets.get('presentation-alternate') ?? null;
  const presentationOutlet = (tab: EditorPaneContent) =>
    tab === codeCanvas ? alternateOutlet : codeOutlet;
  return (
    <Context value={value}>
      {children}
      {value.panes.flatMap((pane) =>
        pane.tabs.map((tab) => (
          <PanePresentation
            key={tab.adapter.descriptor.viewId}
            defer={isPanelSpacePane(pane.id)}
            active={
              (projectActive && presented === tab) ||
              ((!value.presentation || value.panelSpace !== null) &&
                !pane.hidden &&
                isAnchoredAt(
                  pane,
                  pane.id === 'main' ? value.mainAnchor : value.anchor,
                ) &&
                (value.layout.maximizedPaneId === null ||
                  value.layout.maximizedPaneId === pane.id) &&
                pane.activeViewId === tab.adapter.descriptor.viewId)
            }
            outlet={
              presented === tab
                ? presentationOutlet(tab)
                : (value.outlets.get(pane.id) ?? null)
            }
          >
            {value.borrowedMainId === tab.adapter.descriptor.viewId
              ? null
              : tab.render}
          </PanePresentation>
        )),
      )}
      {presented &&
      !value.panes.some((pane) => pane.tabs.includes(presented)) ? (
        <ContentContext
          key={presented.adapter.descriptor.viewId}
          value={{
            active: projectActive,
            outlet: presentationOutlet(presented),
            movable: true,
          }}
        >
          {presented.render}
        </ContentContext>
      ) : null}
      {value.codeBrowserTabs.map((tab) => (
        <ContentContext
          key={tab.adapter.descriptor.viewId}
          value={{
            active: codeApp === tab || codeCanvas === tab,
            outlet: presentationOutlet(tab),
            movable: true,
          }}
        >
          {tab.render}
        </ContentContext>
      ))}
    </Context>
  );
}
export function useEditorSpace() {
  return use(Context);
}

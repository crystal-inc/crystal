import { requestTabPalette } from '../editor-tabs/tabPalette';
import { useOptionalEditorTabsOwner } from '../hooks/useEditorTabs';
import {
  editorTabAnchor,
  editorTabWorkspaceKey,
  tabOwnerWorkspaceKey,
  mainViewAnchor,
  mainViewResource,
  type EditorTab,
  type SplitSide,
} from '../editor-tabs/editorTabs';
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
  type SavedEditorTab,
} from '../storage/editorSpaceStorage';
import { createPortal } from 'react-dom';
import { createEditorSpacePersistence } from '../editor-space/editorSpacePersistence';
import { createEditorPaneLayout } from '../editor-space/editorPaneLayout';
import { createToolsContent } from '../editor-space/toolsContent';
import { useMountEffect } from '@repo/shared/react';
import {
  createEditorSpace,
  type EditorContentAdapter,
} from '../editor-space/editorSpace';

export interface EditorPaneContent {
  readonly adapter: EditorContentAdapter;
  readonly render: ReactNode;
  readonly title?: string;
  close(): void;
}
export interface EditorPane {
  readonly id: string;
  readonly tabs: readonly EditorPaneContent[];
  readonly activeViewId: string | null;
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
  const panesRef = useRef(panes);
  const mainViews = useRef(
    new Map(initial?.mainViews.map((view) => [view.key, view.viewState]) ?? []),
  );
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
            tabs: pane.tabs.map((tab) => ({
              descriptor: tab.adapter.descriptor,
              title: tab.adapter.getMetadata?.().title || tab.title,
              viewState: tab.adapter.captureViewState?.() ?? null,
            })),
          })),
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
  const observeContent = (content: EditorPaneContent) => {
    const id = content.adapter.descriptor.viewId;
    if (subscriptions.current.has(id)) return;
    const releaseState = content.adapter.subscribeViewState?.(checkpoint);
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
      }
    | undefined;
  const [presentation, setPresentation] = useState<Presentation>();
  const presentationRef = useRef<Presentation>(undefined);
  const tabController = tabsOwner?.controller;
  const present = useCallback(
    (content: EditorPaneContent | null | undefined) => {
      const previous = presentationRef.current;
      const snapshot = tabController?.getSnapshot();
      const tab = snapshot?.tabs.find(
        (item) => item.id === snapshot.activeTabId,
      );
      const workspaceKey = tab ? contentWorkspaceKey(tab) : undefined;
      const next =
        content === undefined
          ? undefined
          : previous?.content === content &&
              previous.workspaceKey === workspaceKey
            ? previous
            : { content, workspaceKey };
      presentationRef.current = next;
      setPresentation(next);
    },
    [tabController],
  );
  const [workArea, setWorkArea] = useState(EMPTY_AREA);
  /** While a view is dragged over an unsplit work area: the side it would open on. */
  const [splitDropPreview, setSplitDropPreview] = useState<SplitSide | null>(
    null,
  );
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
    return tab ? contentWorkspaceKey(tab) : undefined;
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
    const resource = tab ? mainViewResource(tab) : undefined;
    space.focus(
      resource?.kind === 'browser' ? resource.contentViewId : 'main-canvas',
      { awaitRegistration: true },
    );
  };
  const currentPane = (paneId: string) =>
    panesRef.current.find((pane) => pane.id === paneId && isHere(pane));

  const open = (content: EditorPaneContent) => {
    const { viewId, paneId, resource } = content.adapter.descriptor;
    if (owners.current.has(viewId))
      throw new Error(`Editor tab ${viewId} is already open`);
    // Content beside Main makes a split of what Main shows, unless a split is
    // already on screen; the split is a tab of its own, anchoring the pane.
    const opening = paneId !== 'main' ? currentTab() : undefined;
    if (opening && opening.resource.kind !== 'split')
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
    // A split shows ONE view beside Main, so new side content replaces it; in
    // Main only a placeholder is replaced.
    const replaced =
      active &&
      (paneId !== 'main' || activeKind === 'tools') &&
      !(resource.kind === 'tools' && activeKind !== 'tools')
        ? active
        : undefined;
    if (replaced) {
      const replacedId = replaced.adapter.descriptor.viewId;
      owners.current.delete(replacedId);
      subscriptions.current.get(replacedId)?.();
      subscriptions.current.delete(replacedId);
      replaced.close();
    }
    owners.current.set(viewId, content);
    observeContent(content);
    const preserveMaximize =
      layoutOwner.getSnapshot().maximizedPaneId === paneId &&
      (replaced || resource.kind === 'tools');
    if (!preserveMaximize) layoutOwner.restore();
    if (preserveMaximize) space.focus(viewId, { awaitRegistration: true });
    else mainFocus();
    setPanes((previous) => {
      const pane = previous.find(
        (value) => value.id === paneId && isHere(value),
      );
      const next: EditorPane = {
        id: paneId,
        tabs: replaced
          ? (pane?.tabs ?? []).map((tab) => (tab === replaced ? content : tab))
          : [...(pane?.tabs ?? []), content],
        activeViewId: viewId,
        hidden: false,
        // The pane belongs to the split on screen (Main's own content to the
        // view it is).
        anchor: anchorFor(paneId),
      };
      return pane
        ? previous.map((value) => (value === pane ? next : value))
        : [...previous, next];
    });
  };
  const openTools = () => requestTabPalette('side');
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
          ? { ...pane, activeViewId: viewId, hidden: false }
          : pane,
      ),
    );
    if (
      content.adapter.descriptor.resource.kind === 'tools' &&
      layoutOwner.getSnapshot().maximizedPaneId === null
    )
      mainFocus();
    else space.focus(viewId, { awaitRegistration: true });
  };
  const close = (viewId?: string) => {
    const id = viewId ?? currentPane('side')?.activeViewId;
    if (!id) return;
    const content = owners.current.get(id);
    if (!content) return;
    const owningPane = panesRef.current.find((pane) =>
      pane.tabs.includes(content),
    );
    if (
      owningPane?.tabs.length === 1 &&
      !owningPane.hidden &&
      isHere(owningPane)
    )
      layoutOwner.restore();
    if (space.getFocusedViewId() === id) {
      const pane = panesRef.current.find((value) =>
        value.tabs.includes(content),
      );
      const siblings = pane?.tabs.filter((tab) => tab !== content) ?? [];
      const replacement =
        siblings[
          Math.min(pane?.tabs.indexOf(content) ?? 0, siblings.length - 1)
        ];
      if (replacement && layoutOwner.getSnapshot().maximizedPaneId === pane?.id)
        space.focus(replacement.adapter.descriptor.viewId, {
          awaitRegistration: true,
        });
      else mainFocus();
    }
    owners.current.delete(id);
    subscriptions.current.get(id)?.();
    subscriptions.current.delete(id);
    content.close();
    setPanes((previous) =>
      previous
        .map((pane) => {
          if (!pane.tabs.includes(content)) return pane;
          const index = pane.tabs.indexOf(content);
          const tabs = pane.tabs.filter((tab) => tab !== content);
          return {
            ...pane,
            tabs,
            activeViewId:
              pane.activeViewId === id
                ? (tabs[Math.min(index, tabs.length - 1)]?.adapter.descriptor
                    .viewId ?? null)
                : pane.activeViewId,
          };
        })
        .filter((pane) => pane.tabs.length > 0),
    );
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
      if (besideMain && restoring && restoring.resource.kind !== 'split')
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
          owners.current.delete(id);
          subscriptions.current.get(id)?.();
          subscriptions.current.delete(id);
          tab.close();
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
  useMountEffect(() => {
    const owner = getPersistenceOwner();
    const generation = ++lifetime.current;
    for (const content of owners.current.values()) observeContent(content);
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
    window.addEventListener('pagehide', owner.flush);
    return () => {
      owner.flush();
      releaseLayout();
      window.removeEventListener('pagehide', owner.flush);
      for (const release of subscriptions.current.values()) release();
      subscriptions.current.clear();
      // React may replay a mount cleanup. Terminal request close belongs to the actual lifetime.
      queueMicrotask(() => {
        if (lifetime.current !== generation) return;
        owner.dispose();
        for (const content of owners.current.values()) content.close();
        owners.current.clear();
      });
    };
  });
  const sidePane = panes.find(
    (pane) => pane.id === 'side' && isAnchoredAt(pane, anchor),
  );
  const mainContent =
    panes.find((pane) => pane.id === 'main' && isAnchoredAt(pane, mainAnchor))
      ?.tabs[0] ?? null;
  // An active split always shows its second half: its content, or the picker.
  const sidePaneVisible = sidePane ? !sidePane.hidden : splitActive;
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
    return panesRef.current.flatMap((pane) =>
      !pane.hidden &&
      isHere(pane) &&
      (maximized === null || maximized === pane.id)
        ? pane.tabs.filter(
            (tab) => tab.adapter.descriptor.viewId === pane.activeViewId,
          )
        : [],
    );
  };
  return {
    mainContent,
    presentation,
    present,
    /** Acquired content in one logical document, including its transient presentation. */
    getContents: (workspaceKey = currentWorkspaceKey()) => {
      const snapshot = tabsOwner?.controller.getSnapshot();
      const content = panesRef.current.flatMap((pane) => {
        const belongs =
          !workspaceKey ||
          pane.anchor?.startsWith(`page:${workspaceKey}:`) ||
          snapshot?.tabs.some(
            (tab) =>
              contentWorkspaceKey(tab) === workspaceKey &&
              (pane.anchor === editorTabAnchor(tab) ||
                pane.anchor === mainViewAnchor(tab)),
          );
        return belongs ? pane.tabs : [];
      });
      const shown = presentationRef.current;
      if (
        shown?.content &&
        (!workspaceKey || shown.workspaceKey === workspaceKey)
      )
        content.push(shown.content);
      return [
        ...new Map(
          content.map((item) => [item.adapter.descriptor.viewId, item]),
        ).values(),
      ];
    },
    // Code borrows the underlying Design pane without writing its saved navigation.
    getVisiblePaneContents,
    getVisibleContents: () => {
      const shown = presentationRef.current;
      return shown
        ? shown.workspaceKey !== currentWorkspaceKey()
          ? []
          : shown.content
            ? [shown.content]
            : []
        : getVisiblePaneContents();
    },
    mainFocus,
    closeOwned: (ownedAnchor: string) => {
      const ids = panesRef.current
        .filter((pane) => pane.anchor === ownedAnchor)
        .flatMap((pane) =>
          pane.tabs.map((tab) => tab.adapter.descriptor.viewId),
        );
      for (const id of ids) close(id);
    },
    getPaneForAnchor: (ownedAnchor: string) =>
      panes.find((pane) => pane.id === 'side' && pane.anchor === ownedAnchor),
    persistenceEnabled: storage !== null,
    /** Whether panes belong to the tabs of a strip rather than to Main's page. */
    tabsOwned: tabsOwner !== null,
    getPanes: () => panesRef.current,
    getAnchor: currentAnchor,
    getWorkspaceKey: currentWorkspaceKey,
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
    outlets,
    open,
    openTools,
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
    splitDropPreview: sidePaneShown ? null : splitDropPreview,
    previewSplitDrop: setSplitDropPreview,
  };
}
const Context = createContext<ReturnType<typeof useOwnedEditorSpace> | null>(
  null,
);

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
  return (
    <Context value={value}>
      {children}
      {value.panes.flatMap((pane) =>
        pane.tabs.map((tab) => (
          <ContentContext
            key={tab.adapter.descriptor.viewId}
            value={{
              active: value.presentation
                ? value.presentation.content === tab
                : !pane.hidden &&
                  isAnchoredAt(
                    pane,
                    pane.id === 'main' ? value.mainAnchor : value.anchor,
                  ) &&
                  (value.layout.maximizedPaneId === null ||
                    value.layout.maximizedPaneId === pane.id) &&
                  pane.activeViewId === tab.adapter.descriptor.viewId,
              outlet:
                value.outlets.get(
                  value.presentation ? 'presentation' : pane.id,
                ) ?? null,
            }}
          >
            {tab.render}
          </ContentContext>
        )),
      )}
      {presented &&
      !value.panes.some((pane) => pane.tabs.includes(presented)) ? (
        <ContentContext
          key={presented.adapter.descriptor.viewId}
          value={{
            active: true,
            outlet: value.outlets.get('presentation') ?? null,
          }}
        >
          {presented.render}
        </ContentContext>
      ) : null}
    </Context>
  );
}
export function useEditorSpace() {
  return use(Context);
}

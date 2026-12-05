import {
  storedWorkspaceRefKey,
  type StoredWorkspaceRef,
} from '@/features/workspace-runtime/storedWorkspaceRef';
import { recentViewKey, type RecentEditorView } from './recentEditorViews';
import { rememberActiveTab, tabAfterLeaving } from './tabActivationHistory';

/** A view that can fill Main on its own: a page, or a browser. */
export type EditorViewResource =
  | {
      readonly kind: 'canvas';
      readonly workspaceId: string;
      readonly pageId: string;
      readonly reference?: StoredWorkspaceRef;
    }
  | {
      readonly kind: 'browser';
      readonly contentViewId: string;
      readonly workspaceId?: string;
      readonly reference?: StoredWorkspaceRef;
    };
export type SplitSide = 'left' | 'right';
export const NEW_SPACE_TITLE = 'New Space';
/**
 * A split: Main's view (`primary`) on `mainSide`, the second view on the
 * other side. The second view is side-pane content anchored to this tab, so
 * the split is a place of its own in the strip rather than a state of a page.
 */
export interface EditorSplitResource {
  readonly kind: 'split';
  readonly splitId: string;
  readonly primary: EditorViewResource;
  readonly mainSide: SplitSide;
  /** The Space owns all of its panes. Primary only keeps the editor in the owning document. */
  readonly panelSpace?: true;
  /** Absent on Spaces saved before automatic names followed the active views. */
  readonly autoTitle?: boolean;
}
export type EditorTabResource = EditorViewResource | EditorSplitResource;
export interface EditorTab {
  readonly id: string;
  readonly resource: EditorTabResource;
  readonly title: string;
  readonly workspaceName?: string;
  /**
   * The workspace (by key) that was open when the tab was opened: a space
   * belongs to it and shows on its strip alone. Tabs saved before this field
   * belong to the workspace their own view names.
   */
  readonly openedIn?: string;
}
export interface EditorTabsSnapshot {
  readonly tabs: readonly EditorTab[];
  readonly activeTabId: string | null;
  readonly contextWorkspaceId: string | null;
  readonly contextWorkspaceKey?: string | null;
  readonly lastTabByWorkspace?: Readonly<Record<string, string>>;
  readonly tabActivationHistory?: readonly string[];
  readonly lastPageByWorkspace?: Readonly<Record<string, string>>;
  readonly recentViews?: Readonly<Record<string, readonly RecentEditorView[]>>;
}
/** The document a resource names, by origin; a split names its Main view's. */
export function editorTabWorkspaceKey(
  resource: Extract<EditorTabResource, { kind: 'canvas' }>,
): string;
export function editorTabWorkspaceKey(
  resource: EditorTabResource,
): string | undefined;
export function editorTabWorkspaceKey(resource: EditorTabResource) {
  const view = resource.kind === 'split' ? resource.primary : resource;
  return view.reference
    ? storedWorkspaceRefKey(view.reference)
    : view.workspaceId;
}
function resourceAnchor(resource: EditorTabResource) {
  return resource.kind === 'canvas'
    ? `page:${editorTabWorkspaceKey(resource)}:${resource.pageId}`
    : resource.kind === 'browser'
      ? `browser:${resource.contentViewId}`
      : `split:${resource.splitId}`;
}
/** The workspace whose strip lists this tab among its spaces. */
export function tabOwnerWorkspaceKey(tab: EditorTab): string | undefined {
  return tab.openedIn ?? editorTabWorkspaceKey(tab.resource);
}
/**
 * Whether a tab is a page of the open document. Without a document key every
 * page tab counts. A page is the open document's only when its origin matches
 * too: the same workspace id in another library is another file.
 */
export function isWorkspacePage(tab: EditorTab, workspaceKey?: string) {
  return (
    tab.resource.kind === 'canvas' &&
    (workspaceKey === undefined ||
      editorTabWorkspaceKey(tab.resource) === workspaceKey)
  );
}
/** Whether a tab is on the strip of the open workspace: its page, or its space. */
export function showsOnWorkspaceStrip(tab: EditorTab, workspaceKey?: string) {
  if (isWorkspacePage(tab, workspaceKey)) return true;
  const owner = tabOwnerWorkspaceKey(tab);
  return (
    workspaceKey === undefined || owner === undefined || owner === workspaceKey
  );
}
export function editorTabAnchor(tab: EditorTab) {
  return resourceAnchor(tab.resource);
}
/** What fills Main while this tab is active: a split's primary view, else the tab's own. */
export function mainViewResource(tab: EditorTab): EditorViewResource {
  return tab.resource.kind === 'split' ? tab.resource.primary : tab.resource;
}
/** The anchor Main's own content belongs to while this tab is active. */
export function mainViewAnchor(tab: EditorTab) {
  return isPanelSpace(tab.resource)
    ? editorTabAnchor(tab)
    : resourceAnchor(mainViewResource(tab));
}
export function isPanelSpace(
  resource: EditorTabResource | undefined,
): resource is EditorSplitResource & { readonly panelSpace: true } {
  return resource?.kind === 'split' && resource.panelSpace === true;
}
export function oppositeSide(side: SplitSide): SplitSide {
  return side === 'left' ? 'right' : 'left';
}
export function sameViewResource(
  a: EditorTabResource,
  b: EditorTabResource,
): boolean {
  if (a.kind === 'canvas' && b.kind === 'canvas')
    return (
      editorTabWorkspaceKey(a) === editorTabWorkspaceKey(b) &&
      a.pageId === b.pageId
    );
  if (a.kind === 'browser' && b.kind === 'browser')
    return a.contentViewId === b.contentViewId;
  return a.kind === 'split' && b.kind === 'split' && a.splitId === b.splitId;
}
const sameResource = sameViewResource;
/** A view's origin always names the document the view itself names. */
function assertOwnReference(resource: EditorTabResource) {
  const view = resource.kind === 'split' ? resource.primary : resource;
  if (view.reference && view.reference.workspaceId !== view.workspaceId)
    throw new Error('Tab reference names another workspace');
}
/**
 * The tabs closing `ids` takes with it: the tabs themselves, and every split
 * whose Main is a browser among them — that browser's content closes with its
 * tab, so a split showing it would be left with nothing in Main.
 */
export function tabsClosedBy(
  tabs: readonly EditorTab[],
  ids: readonly string[],
): EditorTab[] {
  const leaving = tabs.filter((tab) => ids.includes(tab.id));
  const browsers = leaving.flatMap((tab) =>
    tab.resource.kind === 'browser' ? [tab.resource] : [],
  );
  return tabs.filter(
    (tab) =>
      ids.includes(tab.id) ||
      (tab.resource.kind === 'split' &&
        browsers.some((browser) =>
          sameViewResource(
            browser,
            (tab.resource as EditorSplitResource).primary,
          ),
        )),
  );
}
/** The reader's organization, independent of document and renderer lifetimes. */
export function createEditorTabs(
  initial: EditorTabsSnapshot,
  save: (next: EditorTabsSnapshot) => void,
) {
  let snapshot = initial;
  let revision = 0;
  let alive = true;
  const listeners = new Set<() => void>();
  /**
   * `sync` marks a change that only follows the document — a new page's tab,
   * a title, a file's name — rather than the reader moving somewhere, so it
   * leaves a captured intent current.
   */
  const publish = (next: EditorTabsSnapshot, sync = false) => {
    if (!alive) return;
    if (!sync) revision += 1;
    let history = next.tabActivationHistory;
    if (
      !history &&
      snapshot.activeTabId !== next.activeTabId &&
      snapshot.activeTabId
    )
      history = [snapshot.activeTabId];
    if (next.activeTabId && snapshot.activeTabId !== next.activeTabId)
      history = rememberActiveTab(history, next.activeTabId);
    if (history && next.tabs !== snapshot.tabs) {
      const available = new Set(next.tabs.map(({ id }) => id));
      if (history.some((id) => !available.has(id)))
        history = history.filter((id) => available.has(id));
    }
    if (history !== next.tabActivationHistory)
      next = { ...next, tabActivationHistory: history };
    if (snapshot.activeTabId !== next.activeTabId) {
      const leaving = snapshot.tabs.find(
        (tab) => tab.id === snapshot.activeTabId,
      );
      const key =
        leaving &&
        (leaving.resource.kind === 'canvas'
          ? editorTabWorkspaceKey(leaving.resource)
          : tabOwnerWorkspaceKey(leaving));
      if (key && leaving)
        next = {
          ...next,
          lastTabByWorkspace: { ...next.lastTabByWorkspace, [key]: leaving.id },
        };
      if (leaving?.resource.kind === 'canvas')
        next = {
          ...next,
          lastPageByWorkspace: {
            ...next.lastPageByWorkspace,
            [editorTabWorkspaceKey(leaving.resource)]: leaving.resource.pageId,
          },
        };
    }
    snapshot = next;
    save(snapshot);
    for (const listener of listeners) listener();
  };
  /** The workspace open right now, which a newly opened tab belongs to. */
  const currentWorkspaceKey = () =>
    snapshot.contextWorkspaceKey ?? snapshot.contextWorkspaceId ?? undefined;
  return {
    getSnapshot: () => snapshot,
    rememberView(workspaceKey: string, view: RecentEditorView) {
      const previous = snapshot.recentViews?.[workspaceKey] ?? [];
      const key = recentViewKey(view);
      const first = previous[0];
      if (first && recentViewKey(first) === key && first.title === view.title)
        return;
      const views = [
        view,
        ...previous.filter((entry) => recentViewKey(entry) !== key),
      ].slice(0, 32);
      publish(
        {
          ...snapshot,
          recentViews: { ...snapshot.recentViews, [workspaceKey]: views },
        },
        true,
      );
    },
    attach: () => {
      alive = true;
      return () => {
        alive = false;
        revision += 1;
      };
    },
    captureIntent: () => {
      const captured = ++revision;
      return () => alive && revision === captured;
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    open(resource: EditorTabResource, title: string, workspaceName?: string) {
      assertOwnReference(resource);
      const existing = snapshot.tabs.find((tab) =>
        sameResource(tab.resource, resource),
      );
      const tab: EditorTab = existing
        ? {
            ...existing,
            title,
            workspaceName: workspaceName ?? existing.workspaceName,
          }
        : {
            id: crypto.randomUUID(),
            resource,
            title,
            workspaceName,
            openedIn: currentWorkspaceKey(),
          };
      const main = mainViewResource(tab);
      publish({
        ...snapshot,
        contextWorkspaceId:
          main.kind === 'canvas' || main.workspaceId
            ? (main.workspaceId ?? snapshot.contextWorkspaceId)
            : snapshot.contextWorkspaceId,
        contextWorkspaceKey:
          editorTabWorkspaceKey(main) ?? snapshot.contextWorkspaceKey,
        tabs: existing
          ? snapshot.tabs.map((value) => (value.id === tab.id ? tab : value))
          : [...snapshot.tabs, tab],
        activeTabId: tab.id,
      });
      return tab;
    },
    /**
     * Gives every page of a workspace its tab, without moving to any: the
     * open document's pages are all always on the strip.
     */
    ensurePages(
      workspaceId: string,
      pages: readonly { id: string; name: string }[],
      reference?: StoredWorkspaceRef,
    ) {
      const key = reference ? storedWorkspaceRefKey(reference) : workspaceId;
      const missing = pages.filter(
        (page) =>
          !snapshot.tabs.some(
            (tab) =>
              tab.resource.kind === 'canvas' &&
              editorTabWorkspaceKey(tab.resource) === key &&
              tab.resource.pageId === page.id,
          ),
      );
      if (missing.length === 0) return;
      publish(
        {
          ...snapshot,
          tabs: [
            ...snapshot.tabs,
            ...missing.map(
              (page): EditorTab => ({
                id: crypto.randomUUID(),
                resource: {
                  kind: 'canvas',
                  workspaceId,
                  pageId: page.id,
                  reference,
                },
                title: page.name,
              }),
            ),
          ],
          activeTabId: snapshot.activeTabId ?? null,
        },
        true,
      );
    },
    updateTitle(contentViewId: string, title: string) {
      if (!title) return;
      let changed = false;
      const tabs = snapshot.tabs.map((tab) => {
        const main = mainViewResource(tab);
        if (
          main.kind !== 'browser' ||
          main.contentViewId !== contentViewId ||
          tab.title === title
        )
          return tab;
        changed = true;
        return { ...tab, title };
      });
      if (changed) publish({ ...snapshot, tabs }, true);
    },
    activate(id: string) {
      revision += 1;
      const tab = snapshot.tabs.find((tab) => tab.id === id);
      const main = tab ? mainViewResource(tab) : null;
      if (
        tab &&
        main &&
        (id !== snapshot.activeTabId ||
          ((main.kind === 'canvas' || main.workspaceId) &&
            snapshot.contextWorkspaceId !== main.workspaceId) ||
          (main.workspaceId &&
            snapshot.contextWorkspaceKey !== editorTabWorkspaceKey(main)))
      )
        publish({
          ...snapshot,
          activeTabId: id,
          contextWorkspaceId:
            main.kind === 'canvas' || main.workspaceId
              ? (main.workspaceId ?? snapshot.contextWorkspaceId)
              : snapshot.contextWorkspaceId,
          contextWorkspaceKey:
            editorTabWorkspaceKey(main) ?? snapshot.contextWorkspaceKey,
        });
    },
    /** Opens a new split and activates it. A split is never deduplicated. */
    openSplit(
      primary: EditorViewResource,
      mainSide: SplitSide,
      title: string,
      panelSpace?: true,
    ) {
      assertOwnReference(primary);
      const tab: EditorTab = {
        id: crypto.randomUUID(),
        resource: {
          kind: 'split',
          splitId: crypto.randomUUID(),
          primary,
          mainSide,
          ...(panelSpace ? { panelSpace, autoTitle: true } : {}),
        },
        title,
        openedIn: currentWorkspaceKey(),
      };
      const index = snapshot.tabs.findIndex(
        (value) => value.id === snapshot.activeTabId,
      );
      const tabs = [...snapshot.tabs];
      // Beside the tab it was made from when that tab is itself a space.
      tabs.splice(
        index >= 0 && snapshot.tabs[index]!.resource.kind !== 'canvas'
          ? index + 1
          : tabs.length,
        0,
        tab,
      );
      revision += 1;
      publish({
        ...snapshot,
        tabs,
        activeTabId: tab.id,
        contextWorkspaceId:
          primary.kind === 'canvas' || primary.workspaceId
            ? (primary.workspaceId ?? snapshot.contextWorkspaceId)
            : snapshot.contextWorkspaceId,
        contextWorkspaceKey:
          editorTabWorkspaceKey(primary) ?? snapshot.contextWorkspaceKey,
      });
      return tab;
    },
    openSpace(
      primary: Extract<EditorViewResource, { kind: 'canvas' }>,
      title = NEW_SPACE_TITLE,
    ) {
      return this.openSplit(primary, 'left', title, true);
    },
    /** Replaces a split's Main view or swaps the side it sits on. */
    updateSplit(
      id: string,
      patch: {
        primary?: EditorViewResource;
        mainSide?: SplitSide;
        title?: string;
      },
    ) {
      if (patch.primary) assertOwnReference(patch.primary);
      let updated: EditorTab | null = null;
      const tabs = snapshot.tabs.map((tab) => {
        if (tab.id !== id || tab.resource.kind !== 'split') return tab;
        updated = {
          ...tab,
          title: patch.title ?? tab.title,
          resource: {
            ...tab.resource,
            primary: patch.primary ?? tab.resource.primary,
            mainSide: patch.mainSide ?? tab.resource.mainSide,
            ...(tab.resource.panelSpace && patch.title !== undefined
              ? { autoTitle: false }
              : {}),
          },
        };
        return updated;
      });
      if (updated) publish({ ...snapshot, tabs });
      return updated as EditorTab | null;
    },
    close(ids: readonly string[], preferredTabId?: string) {
      const leaving = new Set(
        tabsClosedBy(snapshot.tabs, ids).map((tab) => tab.id),
      );
      const index = snapshot.tabs.findIndex(
        (tab) => tab.id === snapshot.activeTabId,
      );
      const tabs = snapshot.tabs.filter((tab) => !leaving.has(tab.id));
      // Closing a split returns to the view it showed in Main, when open.
      const closingActive = snapshot.tabs[index];
      const preferred = tabs.find((tab) => tab.id === preferredTabId);
      const returnTo =
        closingActive?.resource.kind === 'split'
          ? tabs.find((tab) =>
              sameViewResource(
                tab.resource,
                (closingActive.resource as EditorSplitResource).primary,
              ),
            )
          : undefined;
      // The neighbour comes from the strip the reader is looking at, never
      // from a space another workspace keeps.
      const workspaceKey = currentWorkspaceKey();
      const before = snapshot.tabs
        .slice(0, Math.max(index, 0))
        .filter((tab) => !leaving.has(tab.id));
      const shown = (tab: EditorTab) =>
        showsOnWorkspaceStrip(tab, workspaceKey);
      const neighbour =
        tabs.slice(before.length).find(shown) ??
        before.reverse().find(shown) ??
        tabs[Math.min(Math.max(index, 0), tabs.length - 1)];
      const activeTabId =
        snapshot.activeTabId && !leaving.has(snapshot.activeTabId)
          ? snapshot.activeTabId
          : (tabAfterLeaving(
              snapshot.tabActivationHistory,
              tabs.filter(shown).map(({ id }) => id),
              preferred?.id ?? returnTo?.id ?? neighbour?.id,
            ) ?? null);
      publish({ ...snapshot, tabs, activeTabId });
      return tabs.find((tab) => tab.id === activeTabId) ?? null;
    },
    updateWorkspace(
      workspaceId: string,
      pages: readonly { id: string; name: string }[],
      workspaceName?: string,
      reference?: StoredWorkspaceRef,
    ) {
      let changed = false;
      const tabs = snapshot.tabs.flatMap((tab) => {
        const main = mainViewResource(tab);
        if (
          main.kind !== 'canvas' ||
          editorTabWorkspaceKey(main) !==
            (reference ? storedWorkspaceRefKey(reference) : workspaceId)
        )
          return [tab];
        const pageId = main.pageId;
        const page = pages.find((page) => page.id === pageId);
        if (isPanelSpace(tab.resource)) {
          const fallback = pages[0];
          if (page || !fallback) return [tab];
          changed = true;
          return [
            {
              ...tab,
              resource: {
                ...tab.resource,
                primary: { ...main, pageId: fallback.id },
              },
            },
          ];
        }
        if (!page) {
          changed = true;
          return [];
        }
        if (
          page.name === tab.title &&
          (!workspaceName || workspaceName === tab.workspaceName)
        )
          return [tab];
        changed = true;
        return [
          {
            ...tab,
            title: page.name,
            workspaceName: workspaceName ?? tab.workspaceName,
          },
        ];
      });
      if (changed) {
        const activeKept = tabs.some((tab) => tab.id === snapshot.activeTabId);
        const workspaceKey = currentWorkspaceKey();
        // Losing the page on screen moves the reader; a rename does not.
        publish(
          {
            ...snapshot,
            tabs,
            activeTabId: activeKept
              ? snapshot.activeTabId
              : (tabAfterLeaving(
                  snapshot.tabActivationHistory,
                  tabs
                    .filter((tab) => showsOnWorkspaceStrip(tab, workspaceKey))
                    .map(({ id }) => id),
                  tabs.find((tab) => isWorkspacePage(tab, workspaceKey))?.id ??
                    tabs.find((tab) => showsOnWorkspaceStrip(tab, workspaceKey))
                      ?.id,
                ) ?? null),
          },
          activeKept,
        );
      }
    },
    /** Only an already-opened hosted file can adopt the previous Full-only tab format. */
    adoptLegacyWorkspace(workspaceId: string, reference: StoredWorkspaceRef) {
      if (
        reference.origin.kind !== 'hosted' ||
        reference.workspaceId !== workspaceId
      )
        throw new Error('Legacy tabs belong to the hosted workspace');
      let changed = false;
      const tabs = snapshot.tabs.map((tab): EditorTab => {
        const view = mainViewResource(tab);
        if (view.workspaceId !== workspaceId || view.reference) return tab;
        changed = true;
        const adopted = { ...view, reference };
        return {
          ...tab,
          resource:
            tab.resource.kind === 'split'
              ? { ...tab.resource, primary: adopted }
              : adopted,
        };
      });
      if (changed)
        publish(
          {
            ...snapshot,
            tabs,
            contextWorkspaceKey:
              snapshot.contextWorkspaceId === workspaceId
                ? storedWorkspaceRefKey(reference)
                : snapshot.contextWorkspaceKey,
          },
          true,
        );
    },
    /** Move a tab before `beforeId`, or after every tab when it is `null`. */
    move(id: string, beforeId: string | null) {
      if (id === beforeId) return;
      const tab = snapshot.tabs.find((tab) => tab.id === id);
      if (!tab) return;
      if (
        beforeId !== null &&
        !snapshot.tabs.some((tab) => tab.id === beforeId)
      )
        return;
      const tabs = snapshot.tabs.filter((tab) => tab.id !== id);
      tabs.splice(
        beforeId === null
          ? tabs.length
          : tabs.findIndex((tab) => tab.id === beforeId),
        0,
        tab,
      );
      publish({ ...snapshot, tabs });
    },
  };
}
export type EditorTabsController = ReturnType<typeof createEditorTabs>;

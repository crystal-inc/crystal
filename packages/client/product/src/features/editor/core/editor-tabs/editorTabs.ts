/** A view that can fill Main on its own: a page, or a browser. */
export type EditorViewResource =
  | {
      readonly kind: 'canvas';
      readonly workspaceId: string;
      readonly pageId: string;
    }
  | { readonly kind: 'browser'; readonly contentViewId: string };
export type SplitSide = 'left' | 'right';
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
}
export type EditorTabResource = EditorViewResource | EditorSplitResource;
export interface EditorTab {
  readonly id: string;
  readonly resource: EditorTabResource;
  readonly title: string;
  readonly workspaceName?: string;
}
export interface EditorTabsSnapshot {
  readonly tabs: readonly EditorTab[];
  readonly activeTabId: string | null;
  readonly contextWorkspaceId: string | null;
}
function resourceAnchor(resource: EditorTabResource) {
  return resource.kind === 'canvas'
    ? `page:${resource.workspaceId}:${resource.pageId}`
    : resource.kind === 'browser'
      ? `browser:${resource.contentViewId}`
      : `split:${resource.splitId}`;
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
  return resourceAnchor(mainViewResource(tab));
}
export function oppositeSide(side: SplitSide): SplitSide {
  return side === 'left' ? 'right' : 'left';
}
export function sameViewResource(
  a: EditorTabResource,
  b: EditorTabResource,
): boolean {
  if (a.kind === 'canvas' && b.kind === 'canvas')
    return a.workspaceId === b.workspaceId && a.pageId === b.pageId;
  if (a.kind === 'browser' && b.kind === 'browser')
    return a.contentViewId === b.contentViewId;
  return a.kind === 'split' && b.kind === 'split' && a.splitId === b.splitId;
}
const sameResource = sameViewResource;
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
  const publish = (next: EditorTabsSnapshot) => {
    if (!alive) return;
    revision += 1;
    snapshot = next;
    save(snapshot);
    for (const listener of listeners) listener();
  };
  return {
    getSnapshot: () => snapshot,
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
      const existing = snapshot.tabs.find((tab) =>
        sameResource(tab.resource, resource),
      );
      const tab: EditorTab = existing
        ? {
            ...existing,
            title,
            workspaceName: workspaceName ?? existing.workspaceName,
          }
        : { id: crypto.randomUUID(), resource, title, workspaceName };
      const main = mainViewResource(tab);
      publish({
        ...snapshot,
        contextWorkspaceId:
          main.kind === 'canvas'
            ? main.workspaceId
            : snapshot.contextWorkspaceId,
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
    ) {
      const missing = pages.filter(
        (page) =>
          !snapshot.tabs.some(
            (tab) =>
              tab.resource.kind === 'canvas' &&
              tab.resource.workspaceId === workspaceId &&
              tab.resource.pageId === page.id,
          ),
      );
      if (missing.length === 0) return;
      publish({
        ...snapshot,
        tabs: [
          ...snapshot.tabs,
          ...missing.map(
            (page): EditorTab => ({
              id: crypto.randomUUID(),
              resource: { kind: 'canvas', workspaceId, pageId: page.id },
              title: page.name,
            }),
          ),
        ],
        activeTabId: snapshot.activeTabId ?? null,
      });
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
      if (changed) publish({ ...snapshot, tabs });
    },
    activate(id: string) {
      revision += 1;
      const tab = snapshot.tabs.find((tab) => tab.id === id);
      const main = tab ? mainViewResource(tab) : null;
      if (
        tab &&
        main &&
        (id !== snapshot.activeTabId ||
          (main.kind === 'canvas' &&
            snapshot.contextWorkspaceId !== main.workspaceId))
      )
        publish({
          ...snapshot,
          activeTabId: id,
          contextWorkspaceId:
            main.kind === 'canvas'
              ? main.workspaceId
              : snapshot.contextWorkspaceId,
        });
    },
    /** Opens a new split and activates it. A split is never deduplicated. */
    openSplit(primary: EditorViewResource, mainSide: SplitSide, title: string) {
      const tab: EditorTab = {
        id: crypto.randomUUID(),
        resource: {
          kind: 'split',
          splitId: crypto.randomUUID(),
          primary,
          mainSide,
        },
        title,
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
          primary.kind === 'canvas'
            ? primary.workspaceId
            : snapshot.contextWorkspaceId,
      });
      return tab;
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
          },
        };
        return updated;
      });
      if (updated) publish({ ...snapshot, tabs });
      return updated as EditorTab | null;
    },
    close(ids: readonly string[]) {
      const leaving = new Set(
        tabsClosedBy(snapshot.tabs, ids).map((tab) => tab.id),
      );
      const index = snapshot.tabs.findIndex(
        (tab) => tab.id === snapshot.activeTabId,
      );
      const tabs = snapshot.tabs.filter((tab) => !leaving.has(tab.id));
      // Closing a split returns to the view it showed in Main, when open.
      const closingActive = snapshot.tabs[index];
      const returnTo =
        closingActive?.resource.kind === 'split'
          ? tabs.find((tab) =>
              sameViewResource(
                tab.resource,
                (closingActive.resource as EditorSplitResource).primary,
              ),
            )
          : undefined;
      const activeTabId =
        snapshot.activeTabId && !leaving.has(snapshot.activeTabId)
          ? snapshot.activeTabId
          : (returnTo?.id ??
            tabs[Math.min(Math.max(index, 0), tabs.length - 1)]?.id ??
            null);
      publish({ ...snapshot, tabs, activeTabId });
      return tabs.find((tab) => tab.id === activeTabId) ?? null;
    },
    updateWorkspace(
      workspaceId: string,
      pages: readonly { id: string; name: string }[],
      workspaceName?: string,
    ) {
      let changed = false;
      const tabs = snapshot.tabs.flatMap((tab) => {
        const main = mainViewResource(tab);
        if (main.kind !== 'canvas' || main.workspaceId !== workspaceId)
          return [tab];
        const pageId = main.pageId;
        const page = pages.find((page) => page.id === pageId);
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
      if (changed)
        publish({
          ...snapshot,
          tabs,
          activeTabId: tabs.some((tab) => tab.id === snapshot.activeTabId)
            ? snapshot.activeTabId
            : (tabs[0]?.id ?? null),
        });
    },
    move(id: string, beforeId: string) {
      if (id === beforeId) return;
      const tab = snapshot.tabs.find((tab) => tab.id === id);
      if (!tab || !snapshot.tabs.some((tab) => tab.id === beforeId)) return;
      const tabs = snapshot.tabs.filter((tab) => tab.id !== id);
      tabs.splice(
        tabs.findIndex((tab) => tab.id === beforeId),
        0,
        tab,
      );
      publish({ ...snapshot, tabs });
    },
  };
}
export type EditorTabsController = ReturnType<typeof createEditorTabs>;

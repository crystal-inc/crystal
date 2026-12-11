import {
  storedWorkspaceRefKey,
  type StoredWorkspaceRef,
} from '@/features/workspace-runtime/storedWorkspaceRef';
import { rememberActiveTab, tabAfterLeaving } from './tabActivationHistory';

/** A page of a document: what a tab of the strip shows in Main. */
export interface EditorTabResource {
  readonly kind: 'canvas';
  readonly workspaceId: string;
  readonly pageId: string;
  readonly reference?: StoredWorkspaceRef;
}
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
  readonly contextWorkspaceKey?: string | null;
  readonly tabActivationHistory?: readonly string[];
}
/** The document a page names, by origin. */
export function editorTabWorkspaceKey(resource: EditorTabResource): string {
  return resource.reference
    ? storedWorkspaceRefKey(resource.reference)
    : resource.workspaceId;
}
/**
 * Whether a tab is a page of the open document. Without a document key every
 * page tab counts. A page is the open document's only when its origin matches
 * too: the same workspace id in another library is another file.
 */
export function isWorkspacePage(tab: EditorTab, workspaceKey?: string) {
  return (
    workspaceKey === undefined ||
    editorTabWorkspaceKey(tab.resource) === workspaceKey
  );
}
function sameResource(a: EditorTabResource, b: EditorTabResource): boolean {
  return (
    editorTabWorkspaceKey(a) === editorTabWorkspaceKey(b) &&
    a.pageId === b.pageId
  );
}
/** A page's origin always names the document the page itself names. */
function assertOwnReference(resource: EditorTabResource) {
  if (
    resource.reference &&
    resource.reference.workspaceId !== resource.workspaceId
  )
    throw new Error('Tab reference names another workspace');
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
    snapshot = next;
    save(snapshot);
    for (const listener of listeners) listener();
  };
  /** The workspace open right now, whose pages the strip shows. */
  const currentWorkspaceKey = () =>
    snapshot.contextWorkspaceKey ?? snapshot.contextWorkspaceId ?? undefined;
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
        : { id: crypto.randomUUID(), resource, title, workspaceName };
      publish({
        ...snapshot,
        contextWorkspaceId: resource.workspaceId,
        contextWorkspaceKey: editorTabWorkspaceKey(resource),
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
            ...missing.map((page): EditorTab => ({
              id: crypto.randomUUID(),
              resource: {
                kind: 'canvas',
                workspaceId,
                pageId: page.id,
                reference,
              },
              title: page.name,
            })),
          ],
          activeTabId: snapshot.activeTabId ?? null,
        },
        true,
      );
    },
    activate(id: string) {
      revision += 1;
      const tab = snapshot.tabs.find((tab) => tab.id === id);
      if (
        tab &&
        (id !== snapshot.activeTabId ||
          snapshot.contextWorkspaceId !== tab.resource.workspaceId ||
          snapshot.contextWorkspaceKey !== editorTabWorkspaceKey(tab.resource))
      )
        publish({
          ...snapshot,
          activeTabId: id,
          contextWorkspaceId: tab.resource.workspaceId,
          contextWorkspaceKey: editorTabWorkspaceKey(tab.resource),
        });
    },
    close(ids: readonly string[], preferredTabId?: string) {
      const leaving = new Set(ids);
      const index = snapshot.tabs.findIndex(
        (tab) => tab.id === snapshot.activeTabId,
      );
      const tabs = snapshot.tabs.filter((tab) => !leaving.has(tab.id));
      const preferred = tabs.find((tab) => tab.id === preferredTabId);
      // The neighbour comes from the strip the reader is looking at.
      const workspaceKey = currentWorkspaceKey();
      const before = snapshot.tabs
        .slice(0, Math.max(index, 0))
        .filter((tab) => !leaving.has(tab.id));
      const shown = (tab: EditorTab) => isWorkspacePage(tab, workspaceKey);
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
              preferred?.id ?? neighbour?.id,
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
      const key = reference ? storedWorkspaceRefKey(reference) : workspaceId;
      const tabs = snapshot.tabs.flatMap((tab) => {
        if (editorTabWorkspaceKey(tab.resource) !== key) return [tab];
        const pageId = tab.resource.pageId;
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
      if (changed) {
        const activeKept = tabs.some((tab) => tab.id === snapshot.activeTabId);
        const workspaceKey = currentWorkspaceKey();
        const shown = tabs.filter((tab) => isWorkspacePage(tab, workspaceKey));
        // Losing the page on screen moves the reader; a rename does not.
        publish(
          {
            ...snapshot,
            tabs,
            activeTabId: activeKept
              ? snapshot.activeTabId
              : (tabAfterLeaving(
                  snapshot.tabActivationHistory,
                  shown.map(({ id }) => id),
                  shown[0]?.id,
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
        const view = tab.resource;
        if (view.workspaceId !== workspaceId || view.reference) return tab;
        changed = true;
        return { ...tab, resource: { ...view, reference } };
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

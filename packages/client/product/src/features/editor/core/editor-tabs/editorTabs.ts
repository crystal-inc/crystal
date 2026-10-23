import {
  storedWorkspaceRefKey,
  type StoredWorkspaceRef,
} from '@/features/workspace-runtime/storedWorkspaceRef';

export type EditorTabResource =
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
    };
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
}
export function editorTabWorkspaceKey(
  resource: Extract<EditorTabResource, { kind: 'canvas' }>,
): string {
  return resource.reference
    ? storedWorkspaceRefKey(resource.reference)
    : resource.workspaceId;
}
export function editorTabAnchor(tab: EditorTab) {
  return tab.resource.kind === 'canvas'
    ? `page:${editorTabWorkspaceKey(tab.resource)}:${tab.resource.pageId}`
    : `browser:${tab.resource.contentViewId}`;
}
function sameResource(a: EditorTabResource, b: EditorTabResource) {
  return a.kind === 'canvas' && b.kind === 'canvas'
    ? editorTabWorkspaceKey(a) === editorTabWorkspaceKey(b) &&
        a.pageId === b.pageId
    : a.kind === 'browser' &&
        b.kind === 'browser' &&
        a.contentViewId === b.contentViewId;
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
      if (
        resource.kind === 'canvas' &&
        resource.reference &&
        resource.reference.workspaceId !== resource.workspaceId
      )
        throw new Error('Tab reference names another workspace');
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
        contextWorkspaceId:
          resource.kind === 'canvas' || resource.workspaceId
            ? (resource.workspaceId ?? snapshot.contextWorkspaceId)
            : snapshot.contextWorkspaceId,
        contextWorkspaceKey:
          resource.kind === 'canvas'
            ? editorTabWorkspaceKey(resource)
            : snapshot.contextWorkspaceKey,
        tabs: existing
          ? snapshot.tabs.map((value) => (value.id === tab.id ? tab : value))
          : [...snapshot.tabs, tab],
        activeTabId: tab.id,
      });
      return tab;
    },
    updateTitle(contentViewId: string, title: string) {
      if (!title) return;
      let changed = false;
      const tabs = snapshot.tabs.map((tab) => {
        if (
          tab.resource.kind !== 'browser' ||
          tab.resource.contentViewId !== contentViewId ||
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
      if (
        tab &&
        (id !== snapshot.activeTabId ||
          ((tab.resource.kind === 'canvas' || tab.resource.workspaceId) &&
            snapshot.contextWorkspaceId !== tab.resource.workspaceId) ||
          (tab.resource.kind === 'canvas' &&
            snapshot.contextWorkspaceKey !==
              editorTabWorkspaceKey(tab.resource)))
      )
        publish({
          ...snapshot,
          activeTabId: id,
          contextWorkspaceId:
            tab.resource.kind === 'canvas' || tab.resource.workspaceId
              ? (tab.resource.workspaceId ?? snapshot.contextWorkspaceId)
              : snapshot.contextWorkspaceId,
          contextWorkspaceKey:
            tab.resource.kind === 'canvas'
              ? editorTabWorkspaceKey(tab.resource)
              : snapshot.contextWorkspaceKey,
        });
    },
    close(ids: readonly string[]) {
      const leaving = new Set(ids);
      const index = snapshot.tabs.findIndex(
        (tab) => tab.id === snapshot.activeTabId,
      );
      const tabs = snapshot.tabs.filter((tab) => !leaving.has(tab.id));
      const activeTabId =
        snapshot.activeTabId && !leaving.has(snapshot.activeTabId)
          ? snapshot.activeTabId
          : (tabs[Math.min(Math.max(index, 0), tabs.length - 1)]?.id ?? null);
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
        if (
          tab.resource.kind !== 'canvas' ||
          editorTabWorkspaceKey(tab.resource) !==
            (reference ? storedWorkspaceRefKey(reference) : workspaceId)
        )
          return [tab];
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
      if (changed)
        publish({
          ...snapshot,
          tabs,
          activeTabId: tabs.some((tab) => tab.id === snapshot.activeTabId)
            ? snapshot.activeTabId
            : (tabs[0]?.id ?? null),
        });
    },
    /** Only an already-opened hosted file can adopt the previous Full-only tab format. */
    adoptLegacyWorkspace(workspaceId: string, reference: StoredWorkspaceRef) {
      if (
        reference.origin.kind !== 'hosted' ||
        reference.workspaceId !== workspaceId
      )
        throw new Error('Legacy tabs belong to the hosted workspace');
      let changed = false;
      const tabs = snapshot.tabs.map((tab) => {
        if (
          tab.resource.kind !== 'canvas' ||
          tab.resource.workspaceId !== workspaceId ||
          tab.resource.reference
        )
          return tab;
        changed = true;
        return { ...tab, resource: { ...tab.resource, reference } };
      });
      if (changed)
        publish({
          ...snapshot,
          tabs,
          contextWorkspaceKey:
            snapshot.contextWorkspaceId === workspaceId
              ? storedWorkspaceRefKey(reference)
              : snapshot.contextWorkspaceKey,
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

import { editorTabsV1Schema } from './v1';

/**
 * A saved tab strip in the current shape: page tabs only. Origins are still
 * unchecked; the storage owner validates them with the current reader.
 */
export interface DecodedEditorTabs {
  readonly version: 1;
  readonly tabs: readonly {
    readonly id: string;
    readonly title: string;
    readonly workspaceName?: string;
    readonly resource: {
      readonly kind: 'canvas';
      readonly workspaceId: string;
      readonly pageId: string;
      readonly reference?: unknown;
    };
  }[];
  readonly activeTabId: string | null;
  readonly contextWorkspaceId: string | null;
  readonly contextWorkspaceKey?: string | null;
  readonly tabActivationHistory?: readonly string[];
}

/**
 * Storage ingress for `editorTabs:<owner>`. Every supported payload is the
 * version-1 envelope; 1.0.0 also saved Browser and split (Space) tabs. Those
 * views are gone, so their tabs are left out and the page tabs kept, with the
 * active tab moved to the first page when it was one of them. The saved
 * source is never rewritten here. `null` for anything unreadable.
 */
export function decodeStoredEditorTabs(
  value: unknown,
): DecodedEditorTabs | null {
  const parsed = editorTabsV1Schema.safeParse(value);
  if (!parsed.success) return null;
  const saved = parsed.data;
  const tabs = saved.tabs.flatMap(({ id, title, workspaceName, resource }) =>
    resource.kind === 'canvas'
      ? [
          {
            id,
            title,
            ...(workspaceName === undefined ? {} : { workspaceName }),
            resource: {
              kind: 'canvas' as const,
              workspaceId: resource.workspaceId,
              pageId: resource.pageId,
              ...(resource.reference === undefined
                ? {}
                : { reference: resource.reference }),
            },
          },
        ]
      : [],
  );
  const kept = new Set(tabs.map((tab) => tab.id));
  const active = saved.tabs.find(
    (tab) => tab.id === saved.activeTabId,
  )?.resource;
  const activeWorkspaceId =
    active?.kind === 'split' ? active.primary.workspaceId : active?.workspaceId;
  return {
    version: 1,
    tabs,
    activeTabId:
      saved.activeTabId !== null && kept.has(saved.activeTabId)
        ? saved.activeTabId
        : (tabs[0]?.id ?? null),
    contextWorkspaceId: saved.contextWorkspaceId ?? activeWorkspaceId ?? null,
    ...(saved.contextWorkspaceKey === undefined
      ? {}
      : { contextWorkspaceKey: saved.contextWorkspaceKey }),
    ...(saved.tabActivationHistory
      ? {
          tabActivationHistory: saved.tabActivationHistory.filter((id) =>
            kept.has(id),
          ),
        }
      : {}),
  };
}

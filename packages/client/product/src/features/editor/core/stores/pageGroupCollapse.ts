/** Per-browser, per-workspace collapse state for page groups. */

import { create } from 'zustand';
import { EDITOR_STORAGE_KEYS, editorStorage } from '../storage/editorStorage';

type CollapseMap = Record<string, boolean>;
type CollapseByWorkspace = Record<string, CollapseMap>;

function sanitizeCollapseMap(value: unknown): CollapseMap {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter(
      ([, collapsed]) => typeof collapsed === 'boolean',
    ),
  ) as CollapseMap;
}

function readAll(): CollapseByWorkspace {
  const value = editorStorage.get<unknown>(
    EDITOR_STORAGE_KEYS.pageGroupCollapse,
    {},
  );
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(
      ([workspaceId, collapseMap]) => [
        workspaceId,
        sanitizeCollapseMap(collapseMap),
      ],
    ),
  );
}

interface PageGroupCollapseState {
  workspaceId: string | null;
  collapsed: CollapseMap;
  setWorkspaceId: (workspaceId: string, legacyKey?: string) => void;
  toggle: (groupId: string) => void;
  setCollapsed: (groupId: string, collapsed: boolean) => void;
}

export const usePageGroupCollapseStore = create<PageGroupCollapseState>(
  (set, get) => {
    const write = (collapsed: CollapseMap) => {
      set({ collapsed });
      const workspaceId = get().workspaceId;
      if (!workspaceId) return;
      editorStorage.set(EDITOR_STORAGE_KEYS.pageGroupCollapse, {
        ...readAll(),
        [workspaceId]: collapsed,
      });
    };

    return {
      workspaceId: null,
      collapsed: {},
      setWorkspaceId: (workspaceId, legacyKey) => {
        if (get().workspaceId === workspaceId) return;
        const all = readAll();
        set({
          workspaceId,
          collapsed:
            all[workspaceId] ?? (legacyKey ? all[legacyKey] : undefined) ?? {},
        });
      },
      toggle: (groupId) =>
        write({
          ...get().collapsed,
          [groupId]: !get().collapsed[groupId],
        }),
      setCollapsed: (groupId, collapsed) =>
        write({
          ...get().collapsed,
          [groupId]: collapsed,
        }),
    };
  },
);

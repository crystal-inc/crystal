/**
 * Per-browser, per-workspace set of OPEN page tabs.
 *
 * The page strip shows the pages a reader has open, like a browser's tabs:
 * closing a tab keeps the page in the document and only takes it off this
 * reader's strip; the pages list at the end of the strip reaches every page.
 *
 * `null` means the reader has never changed the set for this workspace, and
 * then every page is open — the strip they had before tabs could be closed.
 * The first change materializes the set, after which a page someone ELSE adds
 * arrives closed (in the pages list) rather than pushing into this strip.
 */

import { create } from 'zustand';
import { EDITOR_STORAGE_KEYS, editorStorage } from '../storage/editorStorage';
import { neighborPageId } from '../operations/pages/neighborPageId';

type OpenByWorkspace = Record<string, readonly string[]>;

function readAll(): OpenByWorkspace {
  const value = editorStorage.get<unknown>(
    EDITOR_STORAGE_KEYS.openPageTabs,
    {},
  );
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).flatMap(
      ([workspaceId, ids]) =>
        Array.isArray(ids)
          ? [[workspaceId, ids.filter((id) => typeof id === 'string')]]
          : [],
    ),
  );
}

/** The pages on the strip, in document order: the open set plus the active page. */
export function visibleOpenPageIds(
  open: readonly string[] | null,
  pageIds: readonly string[],
  activePageId: string | null,
): readonly string[] {
  if (open === null) return pageIds;
  const shown = new Set(open);
  if (activePageId !== null) shown.add(activePageId);
  return pageIds.filter((id) => shown.has(id));
}

export interface ClosedPageTabs {
  readonly open: readonly string[];
  /** The page to show instead, when the active tab was among those closed. */
  readonly nextActivePageId: string | null;
}

/**
 * Closing tabs: the pages leave the strip, and if the active one was among
 * them its NEIGHBOUR takes over — the next surviving tab, else the previous
 * one. The last tab cannot be closed: a strip with nothing on it has no page
 * to show, so a request that would empty it closes nothing.
 */
export function closePageTabs(
  open: readonly string[] | null,
  pageIds: readonly string[],
  activePageId: string | null,
  closing: readonly string[],
): ClosedPageTabs | null {
  const visible = visibleOpenPageIds(open, pageIds, activePageId);
  const leaving = new Set(closing.filter((id) => visible.includes(id)));
  const remaining = visible.filter((id) => !leaving.has(id));
  if (leaving.size === 0 || remaining.length === 0) return null;
  return {
    open: remaining,
    nextActivePageId:
      activePageId !== null && leaving.has(activePageId)
        ? neighborPageId(visible, activePageId, leaving)
        : null,
  };
}

/** Opening a page adds it to the strip (a no-op when everything is open). */
export function openPageTab(
  open: readonly string[] | null,
  pageId: string,
): readonly string[] | null {
  if (open === null || open.includes(pageId)) return open;
  return [...open, pageId];
}

interface OpenPageTabsState {
  workspaceId: string | null;
  open: readonly string[] | null;
  setWorkspaceId: (workspaceId: string, legacyKey?: string) => void;
  /** Replace the open set — the result of `closePageTab` / `openPageTab`. */
  setOpen: (open: readonly string[] | null) => void;
}

export const useOpenPageTabsStore = create<OpenPageTabsState>((set, get) => ({
  workspaceId: null,
  open: null,
  setWorkspaceId: (workspaceId, legacyKey) => {
    if (get().workspaceId === workspaceId) return;
    const all = readAll();
    set({
      workspaceId,
      open:
        all[workspaceId] ?? (legacyKey ? all[legacyKey] : undefined) ?? null,
    });
  },
  setOpen: (open) => {
    if (open === get().open) return;
    set({ open });
    const workspaceId = get().workspaceId;
    if (!workspaceId) return;
    const all = { ...readAll() };
    if (open === null) delete all[workspaceId];
    else all[workspaceId] = open;
    editorStorage.set(EDITOR_STORAGE_KEYS.openPageTabs, all);
  },
}));

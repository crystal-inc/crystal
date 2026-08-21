/** Page-registry capture/restore for action history sidecars. */

import * as Y from 'yjs';
import { SYS_INDEX, SYS_NAME, SYS_PARENT_ID, transact } from '@repo/engine/scene';
import { deepCloneYMap } from './pageClone';

interface WorkspacePageHistoryEntry {
  readonly present: boolean;
  readonly name?: unknown;
  readonly index?: unknown;
  readonly groupId?: unknown;
  /** Detached full page, carried only across a presence change. */
  template?: Y.Map<unknown>;
}

/** Opaque page-registry state used by exact action history sidecars. */
export interface WorkspacePageHistorySnapshot {
  readonly entries: ReadonlyMap<string, WorkspacePageHistoryEntry>;
}

/** Capture page presence and mutable registry fields for one action. */
export function capturePageHistory(
  yPages: Y.Map<Y.Map<unknown>>,
  pageIds: readonly string[],
  fullPageIds: readonly string[] = [],
): WorkspacePageHistorySnapshot {
  const full = new Set(fullPageIds);
  const entries = new Map<string, WorkspacePageHistoryEntry>();
  for (const id of new Set(pageIds)) {
    const yPage = yPages.get(id);
    if (yPage === undefined) {
      entries.set(id, { present: false });
      continue;
    }
    entries.set(id, {
      present: true,
      name: yPage.get(SYS_NAME),
      index: yPage.get(SYS_INDEX),
      groupId: yPage.get(SYS_PARENT_ID),
      ...(full.has(id) ? { template: deepCloneYMap(yPage) } : {}),
    });
  }
  return { entries };
}

/** Restore action-owned page state without replacing live content. */
export function restorePageHistory(
  yPages: Y.Map<Y.Map<unknown>>,
  expected: WorkspacePageHistorySnapshot,
  desired: WorkspacePageHistorySnapshot,
): void {
  const ids = new Set([...expected.entries.keys(), ...desired.entries.keys()]);
  for (const id of ids) {
    const from = expected.entries.get(id) ?? { present: false };
    const to = desired.entries.get(id) ?? { present: false };
    const current = yPages.get(id);
    if (!to.present) {
      if (current !== undefined && from.present && pageMetadataMatches(current, from)) yPages.delete(id);
      continue;
    }
    if (!from.present && to.template !== undefined) {
      const template = to.template;
      yPages.set(id, template);
      // Refresh the detached template: a Y type can be attached only once.
      to.template = deepCloneYMap(template);
      continue;
    }
    if (current === undefined || !from.present) continue;
    restorePageField(current, SYS_NAME, from.name, to.name);
    restorePageField(current, SYS_INDEX, from.index, to.index);
    restorePageField(current, SYS_PARENT_ID, from.groupId, to.groupId);
  }
}

/** Give a page-only action one tracked native item that can own its sidecar. */
export function anchorPageHistoryAction(
  ydoc: Y.Doc,
  yMeta: Y.Map<unknown>,
  updatedAtKey: string,
  origin: object,
): void {
  const previous = yMeta.get(updatedAtKey);
  const previousNumber = typeof previous === 'number' ? previous : 0;
  transact(ydoc, origin, () => {
    yMeta.set(updatedAtKey, Math.max(Date.now(), previousNumber + 1));
  });
}

function pageMetadataMatches(yPage: Y.Map<unknown>, expected: WorkspacePageHistoryEntry): boolean {
  return Object.is(yPage.get(SYS_NAME), expected.name)
    && Object.is(yPage.get(SYS_INDEX), expected.index)
    && Object.is(yPage.get(SYS_PARENT_ID), expected.groupId);
}

function restorePageField(yPage: Y.Map<unknown>, key: string, expected: unknown, desired: unknown): void {
  if (!Object.is(yPage.get(key), expected)) return;
  if (desired === undefined) yPage.delete(key);
  else yPage.set(key, desired);
}

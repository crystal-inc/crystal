/**
 * Manager for page-group records and page membership: the strip arithmetic
 * (anchors, fractional indices, emptied groups), over a
 * {@link PageGroupStorage} — the Yjs `pageGroups` / `pages` maps
 * (`yjsPageGroupStorage`) or the compact `pageGroup` / `page` entities.
 *
 * Membership lives on pages (SYS_PARENT_ID in Yjs, the page placement in the
 * compact model).
 */

import * as Y from 'yjs';
import { createCacheScope } from '@repo/shared';
import {
  indexBetween,
  indicesBetween,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_PARENT_ID,
  transact,
} from '@repo/engine/scene';
import {
  byIndexThenId,
  groupMembers,
  rootSiblings,
  type PageGroupColor,
  type PageStripAnchor,
  type PageStripGroup,
  type PageStripPage,
  type PageStripSibling,
} from './pageStripOrder';

export const GROUP_COLOR = 'group:color';

function indicesForAnchor(
  siblings: readonly PageStripSibling[],
  anchor: PageStripAnchor,
  count: number,
): string[] {
  let at = siblings.length;
  if (anchor && 'before' in anchor) {
    const found = siblings.findIndex((sibling) => sibling.id === anchor.before);
    if (found !== -1) at = found;
  } else if (anchor && 'after' in anchor) {
    const found = siblings.findIndex((sibling) => sibling.id === anchor.after);
    if (found !== -1) at = found + 1;
  }

  return indicesBetween(
    at > 0 ? siblings[at - 1]!.index : null,
    at < siblings.length ? siblings[at]!.index : null,
    count,
  );
}

/** Writes one page-group action makes (one store transaction). */
export interface PageGroupWriter {
  createGroup(
    id: string,
    fields: {
      readonly name: string;
      readonly color: PageGroupColor;
      readonly index: string;
    },
  ): void;
  /** Set a field of a live group; a missing group is a no-op. */
  setGroupField(id: string, key: string, value: unknown): void;
  deleteGroup(id: string): void;
  /** Place a live page under `groupId` (`null`: the root) at `index`. */
  setPageMembership(
    pageId: string,
    groupId: string | null,
    index: string,
  ): void;
  deletePage(pageId: string): void;
}

/** Where page groups and page membership are stored. */
export interface PageGroupStorage {
  /** Every live group's raw record. */
  forEachGroup(fn: (id: string, read: (key: string) => unknown) => void): void;
  hasPage(pageId: string): boolean;
  /** Run one action's writes as one store transaction. */
  write(fn: (writer: PageGroupWriter) => void): void;
  /** Notified when any group record appears, disappears or changes. */
  observe(callback: () => void): () => void;
}

/** The Yjs storage: `pageGroups` records, membership as page `SYS_PARENT_ID`. */
export function yjsPageGroupStorage(
  ydoc: Y.Doc,
  origin: unknown,
  getYGroups: () => Y.Map<Y.Map<unknown>>,
  getYPages: () => Y.Map<Y.Map<unknown>>,
): PageGroupStorage {
  return {
    forEachGroup: (fn) =>
      getYGroups().forEach((yGroup, id) => fn(id, (key) => yGroup.get(key))),
    hasPage: (pageId) => getYPages().has(pageId),
    write: (fn) =>
      transact(ydoc, origin, () =>
        fn({
          createGroup: (id, fields) => {
            const yGroup = new Y.Map<unknown>();
            yGroup.set(SYS_ID, id);
            yGroup.set(SYS_NAME, fields.name);
            yGroup.set(GROUP_COLOR, fields.color);
            yGroup.set(SYS_INDEX, fields.index);
            getYGroups().set(id, yGroup);
          },
          setGroupField: (id, key, value) =>
            getYGroups().get(id)?.set(key, value),
          deleteGroup: (id) => getYGroups().delete(id),
          setPageMembership: (pageId, groupId, index) => {
            const yPage = getYPages().get(pageId);
            if (!yPage) return;
            yPage.set(SYS_PARENT_ID, groupId);
            yPage.set(SYS_INDEX, index);
          },
          deletePage: (pageId) => getYPages().delete(pageId),
        }),
      ),
    observe: (callback) => {
      // Registry-level add/remove plus a shallow observer per group record
      // (never observeDeep — see WorkspacePages).
      const perGroup = new Map<string, Y.Map<unknown>>();
      const watch = () => {
        const groups = getYGroups();
        for (const [id, yGroup] of perGroup) {
          if (groups.get(id) === yGroup) continue;
          yGroup.unobserve(callback);
          perGroup.delete(id);
        }
        groups.forEach((yGroup, id) => {
          if (perGroup.has(id)) return;
          yGroup.observe(callback);
          perGroup.set(id, yGroup);
        });
      };
      const registry = () => {
        watch();
        callback();
      };
      watch();
      getYGroups().observe(registry);
      return () => {
        getYGroups().unobserve(registry);
        for (const yGroup of perGroup.values()) yGroup.unobserve(callback);
        perGroup.clear();
      };
    },
  };
}

export class WorkspacePageGroups {
  private readonly storage: PageGroupStorage;
  private stopObserving: (() => void) | null = null;
  private readonly cacheScope = createCacheScope();
  private readonly sortedGroupsCache = this.cacheScope.slot<
    readonly PageStripGroup[] | null
  >(null);
  private readonly listeners = new Set<() => void>();

  constructor(storage: PageGroupStorage) {
    this.storage = storage;
  }

  getGroups(): readonly PageStripGroup[] {
    return (this.sortedGroupsCache.current ??=
      this.readGroups().sort(byIndexThenId));
  }

  /** Current records, including changes whose observers have yet to publish. */
  readGroups(): PageStripGroup[] {
    const groups: PageStripGroup[] = [];
    this.storage.forEachGroup((id, read) => {
      groups.push({
        id,
        name: (read(SYS_NAME) as string | undefined) ?? '',
        color: (read(GROUP_COLOR) as PageGroupColor | undefined) ?? 'gray',
        index: (read(SYS_INDEX) as string | undefined) ?? '',
      });
    });
    return groups;
  }

  getGroup(id: string): PageStripGroup | undefined {
    return this.getGroups().find((group) => group.id === id);
  }

  addGroup(
    name: string,
    color: PageGroupColor,
    pageIds: readonly string[],
    pagesSnapshot: readonly PageStripPage[],
  ): string {
    const requested = new Set(pageIds);
    const movingPages = pagesSnapshot.filter((page) => requested.has(page.id));
    if (movingPages.length === 0)
      throw new Error('A page group requires at least one live page');

    const groups = this.getGroups();
    const liveGroupIds = new Set(groups.map((group) => group.id));
    const moving = new Set(movingPages.map((page) => page.id));
    const sourceGroupIds = new Set(
      movingPages.flatMap((page) =>
        page.groupId !== null && liveGroupIds.has(page.groupId)
          ? [page.groupId]
          : [],
      ),
    );
    const emptiedSourceGroups = new Set(
      [...sourceGroupIds].filter(
        (groupId) =>
          !pagesSnapshot.some(
            (page) => page.groupId === groupId && !moving.has(page.id),
          ),
      ),
    );

    const root = rootSiblings(pagesSnapshot, groups);
    const first = movingPages[0]!;
    const firstRootId =
      first.groupId !== null && liveGroupIds.has(first.groupId)
        ? first.groupId
        : first.id;
    const disappearingRoots = new Set<string>(emptiedSourceGroups);
    for (const page of movingPages) {
      if (page.groupId === null || !liveGroupIds.has(page.groupId))
        disappearingRoots.add(page.id);
    }
    const remaining = root.filter(
      (sibling) => !disappearingRoots.has(sibling.id),
    );
    let anchor: PageStripAnchor;
    if (disappearingRoots.has(firstRootId)) {
      const firstAt = root.findIndex((sibling) => sibling.id === firstRootId);
      const next = root
        .slice(firstAt + 1)
        .find((sibling) => !disappearingRoots.has(sibling.id));
      anchor = next ? { before: next.id } : null;
    } else {
      anchor = { after: firstRootId };
    }

    const id = `page-group-${crypto.randomUUID()}`;
    const [groupIndex] = indicesForAnchor(remaining, anchor, 1);
    const memberIndices = indicesBetween(null, null, movingPages.length);

    this.storage.write((writer) => {
      writer.createGroup(id, {
        name,
        color,
        index: groupIndex ?? indexBetween(null, null),
      });
      movingPages.forEach((page, index) =>
        writer.setPageMembership(page.id, id, memberIndices[index]!),
      );
      for (const sourceGroupId of emptiedSourceGroups)
        writer.deleteGroup(sourceGroupId);
    });
    return id;
  }

  renameGroup(id: string, name: string): void {
    this.storage.write((writer) => writer.setGroupField(id, SYS_NAME, name));
  }

  setGroupColor(id: string, color: PageGroupColor): void {
    this.storage.write((writer) =>
      writer.setGroupField(id, GROUP_COLOR, color),
    );
  }

  movePagesToGroup(
    pageIds: readonly string[],
    requestedGroupId: string | null,
    anchor: PageStripAnchor,
    pagesSnapshot: readonly PageStripPage[],
  ): void {
    const moving = new Set(pageIds);
    const groups = this.getGroups();
    const groupId =
      requestedGroupId !== null &&
      groups.some((group) => group.id === requestedGroupId)
        ? requestedGroupId
        : null;
    const siblings =
      groupId === null
        ? rootSiblings(pagesSnapshot, groups).filter(
            (sibling) => !moving.has(sibling.id),
          )
        : groupMembers(pagesSnapshot, groups, groupId).filter(
            (page) => !moving.has(page.id),
          );
    const livePageIds = pageIds.filter((pageId) =>
      this.storage.hasPage(pageId),
    );
    const indices = indicesForAnchor(siblings, anchor, livePageIds.length);
    const sourceGroupIds = new Set(
      pagesSnapshot.flatMap((page) =>
        moving.has(page.id) && page.groupId !== null ? [page.groupId] : [],
      ),
    );

    this.storage.write((writer) => {
      livePageIds.forEach((pageId, index) =>
        writer.setPageMembership(pageId, groupId, indices[index]!),
      );
      this.deleteEmptyGroups(
        writer,
        sourceGroupIds,
        moving,
        pagesSnapshot,
        groupId,
      );
    });
  }

  moveGroup(
    groupId: string,
    anchor: PageStripAnchor,
    pagesSnapshot: readonly PageStripPage[],
  ): void {
    const siblings = rootSiblings(pagesSnapshot, this.getGroups()).filter(
      (sibling) => sibling.id !== groupId,
    );
    const [index] = indicesForAnchor(siblings, anchor, 1);
    this.storage.write((writer) => {
      if (index !== undefined) writer.setGroupField(groupId, SYS_INDEX, index);
    });
  }

  ungroup(groupId: string, pagesSnapshot: readonly PageStripPage[]): void {
    const groups = this.getGroups();
    if (!this.getGroup(groupId)) return;
    const members = groupMembers(pagesSnapshot, groups, groupId);
    const siblings = rootSiblings(pagesSnapshot, groups);
    const at = siblings.findIndex((sibling) => sibling.id === groupId);
    const nextId = at === -1 ? undefined : siblings[at + 1]?.id;
    const withoutGroup = siblings.filter((sibling) => sibling.id !== groupId);
    const indices = indicesForAnchor(
      withoutGroup,
      nextId === undefined ? null : { before: nextId },
      members.length,
    );

    this.storage.write((writer) => {
      members.forEach((page, index) =>
        writer.setPageMembership(page.id, null, indices[index]!),
      );
      writer.deleteGroup(groupId);
    });
  }

  removePages(
    pageIds: readonly string[],
    pagesSnapshot: readonly PageStripPage[],
  ): void {
    const removing = new Set(pageIds);
    // A page reads its record lazily, so capture every parent before the
    // records go.
    const sourceGroupIds = new Set(
      pagesSnapshot.flatMap((page) =>
        removing.has(page.id) && page.groupId !== null ? [page.groupId] : [],
      ),
    );
    this.storage.write((writer) => {
      removing.forEach((pageId) => writer.deletePage(pageId));
      sourceGroupIds.forEach((groupId) => {
        const hasSurvivingMember = pagesSnapshot.some(
          (page) => page.groupId === groupId && !removing.has(page.id),
        );
        if (!hasSurvivingMember) writer.deleteGroup(groupId);
      });
    });
  }

  removePage(pageId: string, pagesSnapshot: readonly PageStripPage[]): void {
    this.removePages([pageId], pagesSnapshot);
  }

  subscribeGroupList(callback: () => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  bootstrapInitial(): void {
    this.stopObserving = this.storage.observe(() => this.notify());
  }

  async teardown(
    attempt: (cleanup: () => void | Promise<void>) => Promise<void>,
  ): Promise<void> {
    const stop = this.stopObserving;
    this.stopObserving = null;
    if (stop) await attempt(stop);
    this.listeners.clear();
    this.cacheScope.dispose();
  }

  invalidate(): void {
    this.sortedGroupsCache.current = null;
  }

  private notify(): void {
    this.invalidate();
    for (const callback of [...this.listeners]) callback();
  }

  private deleteEmptyGroups(
    writer: PageGroupWriter,
    candidateIds: ReadonlySet<string>,
    moving: ReadonlySet<string>,
    pagesSnapshot: readonly PageStripPage[],
    destinationGroupId: string | null,
  ): void {
    for (const candidateId of candidateIds) {
      if (candidateId === destinationGroupId) continue;
      const stillHeld = pagesSnapshot.some(
        (page) => page.groupId === candidateId && !moving.has(page.id),
      );
      if (!stillHeld) writer.deleteGroup(candidateId);
    }
  }
}

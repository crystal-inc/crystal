/**
 * CRDT manager for page-group records and page membership.
 *
 * Membership lives on pages through SYS_PARENT_ID. Group records deliberately
 * stay outside the UndoManager scope, matching the existing pages registry.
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
import type { WorkspacePagesHost } from './WorkspacePages';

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

interface GroupObserver {
  readonly yGroup: Y.Map<unknown>;
  readonly callback: () => void;
}

export class WorkspacePageGroups {
  private readonly host: WorkspacePagesHost;
  private readonly ydoc: Y.Doc;
  private readonly getYPageGroups: () => Y.Map<Y.Map<unknown>>;
  private readonly getYPages: () => Y.Map<Y.Map<unknown>>;

  private groupObserver: (() => void) | null = null;
  private readonly groupMetaObservers = new Map<string, GroupObserver>();
  private readonly cacheScope = createCacheScope();
  private readonly sortedGroupsCache = this.cacheScope.slot<
    readonly PageStripGroup[] | null
  >(null);
  private readonly listeners = new Set<() => void>();

  constructor(
    host: WorkspacePagesHost,
    getYPageGroups: () => Y.Map<Y.Map<unknown>>,
    getYPages: () => Y.Map<Y.Map<unknown>>,
  ) {
    this.host = host;
    this.ydoc = host.ydoc;
    this.getYPageGroups = getYPageGroups;
    this.getYPages = getYPages;
  }

  private get yGroups(): Y.Map<Y.Map<unknown>> {
    return this.getYPageGroups();
  }

  private get yPages(): Y.Map<Y.Map<unknown>> {
    return this.getYPages();
  }

  getGroups(): readonly PageStripGroup[] {
    if (this.sortedGroupsCache.current) return this.sortedGroupsCache.current;
    const groups: PageStripGroup[] = [];
    this.yGroups.forEach((yGroup, id) => {
      groups.push({
        id,
        name: (yGroup.get(SYS_NAME) as string | undefined) ?? '',
        color:
          (yGroup.get(GROUP_COLOR) as PageGroupColor | undefined) ?? 'gray',
        index: (yGroup.get(SYS_INDEX) as string | undefined) ?? '',
      });
    });
    groups.sort(byIndexThenId);
    this.sortedGroupsCache.current = groups;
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

    transact(this.ydoc, this.host, () => {
      const yGroup = new Y.Map<unknown>();
      yGroup.set(SYS_ID, id);
      yGroup.set(SYS_NAME, name);
      yGroup.set(GROUP_COLOR, color);
      yGroup.set(SYS_INDEX, groupIndex ?? indexBetween(null, null));
      this.yGroups.set(id, yGroup);

      movingPages.forEach((page, index) => {
        const yPage = this.yPages.get(page.id);
        if (!yPage) return;
        yPage.set(SYS_PARENT_ID, id);
        yPage.set(SYS_INDEX, memberIndices[index]!);
      });
      for (const sourceGroupId of emptiedSourceGroups)
        this.yGroups.delete(sourceGroupId);
    });
    return id;
  }

  renameGroup(id: string, name: string): void {
    transact(this.ydoc, this.host, () =>
      this.yGroups.get(id)?.set(SYS_NAME, name),
    );
  }

  setGroupColor(id: string, color: PageGroupColor): void {
    transact(this.ydoc, this.host, () =>
      this.yGroups.get(id)?.set(GROUP_COLOR, color),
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
    const livePageIds = pageIds.filter((pageId) => this.yPages.has(pageId));
    const indices = indicesForAnchor(siblings, anchor, livePageIds.length);
    const sourceGroupIds = new Set(
      pagesSnapshot.flatMap((page) =>
        moving.has(page.id) && page.groupId !== null ? [page.groupId] : [],
      ),
    );

    transact(this.ydoc, this.host, () => {
      livePageIds.forEach((pageId, index) => {
        const yPage = this.yPages.get(pageId);
        if (!yPage) return;
        yPage.set(SYS_PARENT_ID, groupId);
        yPage.set(SYS_INDEX, indices[index]!);
      });
      this.deleteEmptyGroups(sourceGroupIds, moving, pagesSnapshot, groupId);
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
    transact(this.ydoc, this.host, () => {
      if (index !== undefined) this.yGroups.get(groupId)?.set(SYS_INDEX, index);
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

    transact(this.ydoc, this.host, () => {
      members.forEach((page, index) => {
        const yPage = this.yPages.get(page.id);
        if (!yPage) return;
        yPage.set(SYS_PARENT_ID, null);
        yPage.set(SYS_INDEX, indices[index]!);
      });
      this.yGroups.delete(groupId);
    });
  }

  removePages(
    pageIds: readonly string[],
    pagesSnapshot: readonly PageStripPage[],
  ): void {
    const removing = new Set(pageIds);
    // WorkspacePage reads lazily from its Y.Map, so capture every parent before
    // deleting records detaches those maps from the document.
    const sourceGroupIds = new Set(
      pagesSnapshot.flatMap((page) =>
        removing.has(page.id) && page.groupId !== null ? [page.groupId] : [],
      ),
    );
    transact(this.ydoc, this.host, () => {
      removing.forEach((pageId) => this.yPages.delete(pageId));
      sourceGroupIds.forEach((groupId) => {
        const hasSurvivingMember = pagesSnapshot.some(
          (page) => page.groupId === groupId && !removing.has(page.id),
        );
        if (!hasSurvivingMember) this.yGroups.delete(groupId);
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
    this.yGroups.forEach((yGroup, id) => this.observeGroup(id, yGroup));
    this.groupObserver = () => {
      this.reconcileGroups();
      this.notify();
    };
    this.yGroups.observe(this.groupObserver);
  }

  async teardown(
    attempt: (cleanup: () => void | Promise<void>) => Promise<void>,
  ): Promise<void> {
    await attempt(() => {
      if (this.groupObserver) this.yGroups.unobserve(this.groupObserver);
    });
    this.groupObserver = null;
    for (const { yGroup, callback } of this.groupMetaObservers.values()) {
      await attempt(() => yGroup.unobserve(callback));
    }
    this.groupMetaObservers.clear();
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

  private observeGroup(id: string, yGroup: Y.Map<unknown>): void {
    const callback = () => this.notify();
    yGroup.observe(callback);
    this.groupMetaObservers.set(id, { yGroup, callback });
  }

  private reconcileGroups(): void {
    const liveIds = new Set(this.yGroups.keys());
    for (const [id, observer] of this.groupMetaObservers) {
      if (liveIds.has(id)) continue;
      observer.yGroup.unobserve(observer.callback);
      this.groupMetaObservers.delete(id);
    }
    this.yGroups.forEach((yGroup, id) => {
      if (!this.groupMetaObservers.has(id)) this.observeGroup(id, yGroup);
    });
    this.invalidate();
  }

  private deleteEmptyGroups(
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
      if (!stillHeld) this.yGroups.delete(candidateId);
    }
  }
}

/**
 * Pure ordering model for the page tab strip.
 *
 * Groups and ungrouped pages are SIBLINGS in one root fractional-index space,
 * exactly like `SceneGraph` children under a shared parent. A page's own index
 * is relative to its parent — the group when it has one, the root otherwise.
 * Group contiguity is therefore structural: a page has no way to sit visually
 * inside a group without belonging to it.
 *
 * No Yjs here. `WorkspacePageGroups` and `WorkspaceDoc` feed plain snapshots in.
 */

export type PageGroupColor =
  | 'gray'
  | 'blue'
  | 'green'
  | 'yellow'
  | 'orange'
  | 'purple';

export const PAGE_GROUP_COLORS: readonly PageGroupColor[] = [
  'blue',
  'green',
  'purple',
  'orange',
  'yellow',
  'gray',
];

export interface PageStripPage {
  readonly id: string;
  readonly name: string;
  readonly index: string;
  /** Owning group id, or `null` for a root-level page. */
  readonly groupId: string | null;
}

export interface PageStripGroup {
  readonly id: string;
  readonly name: string;
  readonly color: PageGroupColor;
  readonly index: string;
}

export type PageStripEntry =
  | { readonly kind: 'page'; readonly page: PageStripPage }
  | {
      readonly kind: 'group';
      readonly group: PageStripGroup;
      readonly pages: readonly PageStripPage[];
    };

/** Index strings compare lexicographically; id breaks ties into a TOTAL order. */
export function byIndexThenId(
  a: { index: string; id: string },
  b: { index: string; id: string },
): number {
  if (a.index !== b.index) return a.index < b.index ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

interface PagePartition {
  /** Pages the strip draws at root level. */
  readonly rootPages: PageStripPage[];
  /** Live group id → its member pages, unsorted. */
  readonly members: Map<string, PageStripPage[]>;
}

/**
 * The ONE definition of root-ness: a page is a root entity when it has no group,
 * OR when its `groupId` names a group that does not exist. The second case is
 * real — a group deleted remotely leaves its members behind — and those pages
 * must be root entities for EVERY consumer, or the strip renders a page that
 * index math cannot see.
 */
export function partitionPages(
  pages: readonly PageStripPage[],
  groups: readonly PageStripGroup[],
): PagePartition {
  const liveGroupIds = new Set(groups.map((g) => g.id));
  const members = new Map<string, PageStripPage[]>();
  const rootPages: PageStripPage[] = [];

  for (const page of pages) {
    const { groupId } = page;
    if (groupId === null || !liveGroupIds.has(groupId)) {
      rootPages.push(page);
      continue;
    }
    const bucket = members.get(groupId);
    if (bucket) bucket.push(page);
    else members.set(groupId, [page]);
  }

  return { rootPages, members };
}

/** Where a moved entity lands among its destination siblings. `null` means the end. */
export type PageStripAnchor =
  | { readonly before: string }
  | { readonly after: string }
  | null;

/** An orderable entity in one index space: a root page, a group, or a member page. */
export interface PageStripSibling {
  readonly id: string;
  readonly index: string;
}

/** Root pages and groups in their one shared index space. */
export function rootSiblings(
  pages: readonly PageStripPage[],
  groups: readonly PageStripGroup[],
): PageStripSibling[] {
  const { rootPages } = partitionPages(pages, groups);
  return [
    ...rootPages.map((page) => ({ id: page.id, index: page.index })),
    ...groups.map((group) => ({ id: group.id, index: group.index })),
  ].sort(byIndexThenId);
}

/** A group's members in their own index space. */
export function groupMembers(
  pages: readonly PageStripPage[],
  groups: readonly PageStripGroup[],
  groupId: string,
): PageStripPage[] {
  const { members } = partitionPages(pages, groups);
  return [...(members.get(groupId) ?? [])].sort(byIndexThenId);
}

/**
 * Root entities in strip order, each group carrying its members in their own
 * order. A group with no live members is omitted — the registry cleans empty
 * groups up eagerly, so this only covers a transient remote state.
 */
export function buildPageStripEntries(
  pages: readonly PageStripPage[],
  groups: readonly PageStripGroup[],
): PageStripEntry[] {
  const { rootPages, members } = partitionPages(pages, groups);

  const entries: PageStripEntry[] = [
    ...rootPages.map((page): PageStripEntry => ({ kind: 'page', page })),
    ...groups.flatMap((group): PageStripEntry[] => {
      const owned = members.get(group.id);
      if (!owned || owned.length === 0) return [];
      return [{ kind: 'group', group, pages: [...owned].sort(byIndexThenId) }];
    }),
  ];

  return entries.sort((a, b) =>
    byIndexThenId(
      a.kind === 'page' ? a.page : a.group,
      b.kind === 'page' ? b.page : b.group,
    ),
  );
}

/** Every page in visible strip order — groups read out in place. */
export function flattenPageStrip(
  entries: readonly PageStripEntry[],
): PageStripPage[] {
  return entries.flatMap((entry) =>
    entry.kind === 'page' ? [entry.page] : [...entry.pages],
  );
}

/**
 * Largest index among root entities, for appending a new one at the end. Reads
 * root-ness from `partitionPages`, so a page orphaned by a deleted group counts
 * here exactly as `buildPageStripEntries` draws it.
 */
export function lastRootIndex(
  pages: readonly PageStripPage[],
  groups: readonly PageStripGroup[],
): string | null {
  const indices = [
    ...partitionPages(pages, groups).rootPages.map((p) => p.index),
    ...groups.map((g) => g.index),
  ];
  if (indices.length === 0) return null;
  return indices.reduce((max, index) => (index > max ? index : max));
}

/** First palette color no live group uses; wraps once all are taken. */
export function nextUnusedGroupColor(
  groups: readonly PageStripGroup[],
): PageGroupColor {
  const taken = new Set(groups.map((g) => g.color));
  return (
    PAGE_GROUP_COLORS.find((color) => !taken.has(color)) ??
    PAGE_GROUP_COLORS[0]!
  );
}

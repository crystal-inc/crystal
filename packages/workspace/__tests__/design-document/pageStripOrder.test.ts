import { describe, expect, it } from 'vitest';
import {
  buildPageStripEntries,
  groupMembers,
  flattenPageStrip,
  lastRootIndex,
  nextUnusedGroupColor,
  PAGE_GROUP_COLORS,
  rootSiblings,
  type PageStripGroup,
  type PageStripPage,
} from '../../src/design-document/pageStripOrder';

const page = (
  id: string,
  index: string,
  groupId: string | null = null,
): PageStripPage => ({
  id,
  name: id,
  index,
  groupId,
});

const group = (id: string, index: string): PageStripGroup => ({
  id,
  name: id,
  color: 'blue',
  index,
});

describe('page strip order', () => {
  it('uses the same interleaved root order for the strip, flattened pages and sibling reader', () => {
    const pages = [
      page('p1', 'a0'),
      page('p2', 'a2', 'g1'),
      page('p3', 'a3', 'g1'),
      page('p4', 'a4'),
    ];
    const groups = [group('g1', 'a1'), group('empty', 'a8')];
    const entries = buildPageStripEntries(pages, groups);
    expect(
      entries.map((entry) =>
        entry.kind === 'page' ? entry.page.id : entry.group.id,
      ),
    ).toEqual(['p1', 'g1', 'p4']);
    const groupEntry = entries[1];
    if (groupEntry?.kind !== 'group') throw new Error('expected group entry');
    expect(groupEntry.pages.map(({ id }) => id)).toEqual(['p2', 'p3']);
    expect(flattenPageStrip(entries).map(({ id }) => id)).toEqual([
      'p1',
      'p2',
      'p3',
      'p4',
    ]);
    // Empty groups are kept in authored sibling order but invisible in the strip.
    expect(rootSiblings(pages, groups)).toEqual([
      { id: 'p1', index: 'a0' },
      { id: 'g1', index: 'a1' },
      { id: 'p4', index: 'a4' },
      { id: 'empty', index: 'a8' },
    ]);
    expect(
      lastRootIndex(
        [page('p1', 'a0'), page('p2', 'a9', 'g1')],
        [group('g1', 'a1')],
      ),
    ).toBe('a1');
  });

  it('treats a page with a missing group as root without returning fictitious group members', () => {
    const orphan = page('orphan', 'a5', 'ghost');
    const pages = [page('p1', 'a0'), orphan];
    expect(buildPageStripEntries(pages, [])).toEqual(
      pages.map((page) => ({ kind: 'page', page })),
    );
    expect(lastRootIndex(pages, [])).toBe('a5');
    expect(lastRootIndex([], [])).toBeNull();
    expect(rootSiblings(pages, [])).toEqual([
      { id: 'p1', index: 'a0' },
      { id: orphan.id, index: orphan.index },
    ]);
    expect(groupMembers(pages, [], 'ghost')).toEqual([]);
  });

  it('breaks equal root index ties by page ID', () => {
    const a = page('pA', 'a0');
    const b = page('pB', 'a0');
    expect(buildPageStripEntries([b, a], [])).toEqual([
      { kind: 'page', page: a },
      { kind: 'page', page: b },
    ]);
  });

  it('chooses the first available group color and wraps after the palette is exhausted', () => {
    const groups = PAGE_GROUP_COLORS.map((color, i) => ({
      ...group(`g${i}`, `a${i}`),
      color,
    }));
    expect(nextUnusedGroupColor(groups.slice(0, 1))).toBe(PAGE_GROUP_COLORS[1]);
    expect(nextUnusedGroupColor(groups)).toBe(PAGE_GROUP_COLORS[0]);
  });
});

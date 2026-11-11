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

const page = (id: string, index: string, groupId: string | null = null): PageStripPage => ({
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

describe('buildPageStripEntries', () => {
  it('interleaves groups and loose pages in one root index space', () => {
    const entries = buildPageStripEntries(
      [page('p1', 'a0'), page('p2', 'a2', 'g1'), page('p3', 'a3', 'g1'), page('p4', 'a4')],
      [group('g1', 'a1')],
    );

    expect(entries.map((e) => (e.kind === 'page' ? e.page.id : e.group.id))).toEqual([
      'p1',
      'g1',
      'p4',
    ]);
    const groupEntry = entries[1];
    expect(groupEntry).toMatchObject({ kind: 'group' });
    if (groupEntry?.kind !== 'group') throw new Error('expected group entry');
    expect(groupEntry.pages.map((p) => p.id)).toEqual(['p2', 'p3']);
  });

  it('treats a page pointing at a missing group as a loose page', () => {
    const entries = buildPageStripEntries([page('p1', 'a0', 'ghost')], []);

    expect(entries).toEqual([{ kind: 'page', page: page('p1', 'a0', 'ghost') }]);
  });

  it('omits a group with no members', () => {
    const entries = buildPageStripEntries([page('p1', 'a0')], [group('g1', 'a1')]);

    expect(entries).toEqual([{ kind: 'page', page: page('p1', 'a0') }]);
  });

  it('breaks index ties by id so ordering is deterministic', () => {
    const entries = buildPageStripEntries([page('pB', 'a0'), page('pA', 'a0')], []);

    expect(entries.map((e) => (e.kind === 'page' ? e.page.id : e.group.id))).toEqual(['pA', 'pB']);
  });
});

describe('flattenPageStrip', () => {
  it('reads groups out in place, as the eye sees the strip', () => {
    const entries = buildPageStripEntries(
      [page('p1', 'a0'), page('p2', 'a2', 'g1'), page('p3', 'a3', 'g1'), page('p4', 'a4')],
      [group('g1', 'a1')],
    );

    expect(flattenPageStrip(entries).map((p) => p.id)).toEqual(['p1', 'p2', 'p3', 'p4']);
  });
});

describe('lastRootIndex', () => {
  it('returns the largest index across groups and ungrouped pages', () => {
    expect(lastRootIndex([page('p1', 'a0'), page('p2', 'a9', 'g1')], [group('g1', 'a1')])).toBe('a1');
  });

  it('counts a page whose group is missing, since the strip renders it at root', () => {
    expect(lastRootIndex([page('p1', 'a0'), page('p2', 'a5', 'ghost')], [])).toBe('a5');
  });

  it('returns null when the document has no root entities', () => {
    expect(lastRootIndex([], [])).toBeNull();
  });
});

describe('sibling readers', () => {
  it('counts a page whose group is missing as a root sibling', () => {
    expect(rootSiblings([page('orphan', 'a1', 'ghost')], [])).toEqual([
      { id: 'orphan', index: 'a1' },
    ]);
  });

  it('interleaves groups and root pages in one index space', () => {
    expect(
      rootSiblings(
        [page('left', 'a0'), page('right', 'a2')],
        [group('middle', 'a1')],
      ).map((sibling) => sibling.id),
    ).toEqual(['left', 'middle', 'right']);
  });

  it('returns no members for an unknown group', () => {
    expect(groupMembers([page('p1', 'a0')], [], 'ghost')).toEqual([]);
  });
});

describe('nextUnusedGroupColor', () => {
  it('returns the first palette entry no live group uses', () => {
    expect(nextUnusedGroupColor([{ ...group('g1', 'a0'), color: PAGE_GROUP_COLORS[0]! }])).toBe(
      PAGE_GROUP_COLORS[1],
    );
  });

  it('wraps to the first entry once every color is taken', () => {
    const groups = PAGE_GROUP_COLORS.map((color, i) => ({ ...group(`g${i}`, `a${i}`), color }));

    expect(nextUnusedGroupColor(groups)).toBe(PAGE_GROUP_COLORS[0]);
  });
});

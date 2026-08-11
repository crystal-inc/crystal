import { describe, expect, it } from 'vitest';
import { buildPageStripEntries } from '@repo/workspace';
import { commitTabDrop } from '@/features/editor/templates/primary/page-tabs/usePageTabDrag';

const entries = buildPageStripEntries(
  [
    { id: 'p1', name: 'One', index: 'a0', groupId: null },
    { id: 'p2', name: 'Two', index: 'a0', groupId: 'g1' },
    { id: 'p3', name: 'Three', index: 'a1', groupId: 'g1' },
  ],
  [{ id: 'g1', name: 'Design', color: 'blue', index: 'a1' }],
);

describe('commitTabDrop', () => {
  it('drops before a grouped page into that page group', () => {
    expect(
      commitTabDrop(
        { kind: 'before', entityId: 'p3', entityKind: 'page' },
        entries,
      ),
    ).toEqual({ groupId: 'g1', anchor: { before: 'p3' } });
  });

  it('drops after a root page at the root', () => {
    expect(
      commitTabDrop(
        { kind: 'after', entityId: 'p1', entityKind: 'page' },
        entries,
      ),
    ).toEqual({ groupId: null, anchor: { after: 'p1' } });
  });

  it('drops onto a group body at the end of that group', () => {
    expect(
      commitTabDrop({ kind: 'into-group', groupId: 'g1' }, entries),
    ).toEqual({ groupId: 'g1', anchor: null });
  });

  it('addresses the root space when the target is a group', () => {
    expect(
      commitTabDrop(
        { kind: 'before', entityId: 'g1', entityKind: 'group' },
        entries,
      ),
    ).toEqual({ groupId: null, anchor: { before: 'g1' } });
  });

  it('returns null for no target', () => {
    expect(commitTabDrop(null, entries)).toBeNull();
  });
});

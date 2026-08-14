import { describe, expect, it } from 'vitest';
import {
  resolveTabDropTarget,
  type TabDropCandidate,
} from '@/features/editor/templates/primary/page-tabs/resolveTabDropTarget';

const pageCandidate = (
  id: string,
  left: number,
  right: number,
  parentGroupId: string | null = null,
): TabDropCandidate => ({
  kind: 'page',
  id,
  left,
  right,
  parentGroupId,
});

const groupCandidate = (
  id: string,
  left: number,
  right: number,
): TabDropCandidate => ({
  kind: 'group',
  id,
  left,
  right,
});

describe('resolveTabDropTarget', () => {
  const strip = [pageCandidate('p1', 0, 100), pageCandidate('p2', 100, 200)];

  it('targets the left half of a tab as before', () => {
    expect(resolveTabDropTarget(strip, 120, ['p1'], 'page')).toEqual({
      kind: 'before',
      entityId: 'p2',
      entityKind: 'page',
    });
  });

  it('targets the right half of a tab as after', () => {
    expect(resolveTabDropTarget(strip, 180, ['p1'], 'page')).toEqual({
      kind: 'after',
      entityId: 'p2',
      entityKind: 'page',
    });
  });

  it('drops a page onto a group body', () => {
    expect(
      resolveTabDropTarget([groupCandidate('g1', 0, 80)], 40, ['p1'], 'page'),
    ).toEqual({
      kind: 'into-group',
      groupId: 'g1',
    });
  });

  it('uses a group edge to keep a page in the root space', () => {
    expect(
      resolveTabDropTarget([groupCandidate('g1', 0, 100)], 5, ['p1'], 'page'),
    ).toEqual({ kind: 'before', entityId: 'g1', entityKind: 'group' });
    expect(
      resolveTabDropTarget([groupCandidate('g1', 0, 100)], 95, ['p1'], 'page'),
    ).toEqual({ kind: 'after', entityId: 'g1', entityKind: 'group' });
  });

  it('drops a group beside another group rather than nesting it', () => {
    expect(
      resolveTabDropTarget([groupCandidate('g1', 0, 80)], 20, ['g2'], 'group'),
    ).toEqual({
      kind: 'before',
      entityId: 'g1',
      entityKind: 'group',
    });
    expect(
      resolveTabDropTarget([groupCandidate('g1', 0, 80)], 70, ['g2'], 'group'),
    ).toEqual({
      kind: 'after',
      entityId: 'g1',
      entityKind: 'group',
    });
  });

  it('lets a group move beside a loose root page', () => {
    expect(
      resolveTabDropTarget(
        [pageCandidate('p1', 0, 100), groupCandidate('g1', 100, 220)],
        25,
        ['g1'],
        'group',
      ),
    ).toEqual({ kind: 'before', entityId: 'p1', entityKind: 'page' });
  });

  it('resolves the root gap between adjacent groups for a page drag', () => {
    expect(
      resolveTabDropTarget(
        [groupCandidate('g1', 0, 80), groupCandidate('g2', 100, 180)],
        90,
        ['p1'],
        'page',
      ),
    ).toEqual({ kind: 'before', entityId: 'g2', entityKind: 'group' });
  });

  it('ignores candidates included in the drag group', () => {
    expect(resolveTabDropTarget(strip, 50, ['p1'], 'page')).toBeNull();
  });

  it('returns null outside every candidate', () => {
    expect(resolveTabDropTarget(strip, 900, [], 'page')).toBeNull();
  });

  it('prefers the narrower member tab over its overlapping group', () => {
    const nested = [
      groupCandidate('g1', 0, 200),
      pageCandidate('p2', 100, 200, 'g1'),
    ];

    expect(resolveTabDropTarget(nested, 150, [], 'page')).toEqual({
      kind: 'after',
      entityId: 'p2',
      entityKind: 'page',
    });
  });

  it('ignores member tabs while dragging a group in the root space', () => {
    const nested = [
      groupCandidate('g1', 0, 200),
      pageCandidate('p2', 100, 200, 'g1'),
    ];

    expect(resolveTabDropTarget(nested, 150, ['g2'], 'group')).toEqual({
      kind: 'after',
      entityId: 'g1',
      entityKind: 'group',
    });
  });
});

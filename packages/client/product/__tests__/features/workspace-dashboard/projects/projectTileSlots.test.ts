import { describe, expect, it } from 'vitest';
import type { ProjectId, TeamId, WorkspaceId, WorkspaceSummary } from '@repo/workspace';
import { projectTileSlots } from '@/features/workspace-dashboard/projects/components/project-card/projectTileSlots';

function workspace(
  id: string,
  { lastOpenedAt, createdAt }: { lastOpenedAt: number | null; createdAt: number },
): WorkspaceSummary {
  return {
    id: id as WorkspaceId,
    name: id,
    location: {
      kind: 'project',
      teamId: 'team-1' as TeamId,
      projectId: 'project-1' as ProjectId,
    },
    sortKey: id,
    thumbnail: null,
    createdBy: 'user' as never,
    updatedBy: 'user' as never,
    createdAt,
    updatedAt: createdAt,
    trashedAt: null,
    lastOpenedAt,
  };
}

const opened = (id: string, at: number) =>
  workspace(id, { lastOpenedAt: at, createdAt: 0 });
const neverOpened = (id: string, createdAt: number) =>
  workspace(id, { lastOpenedAt: null, createdAt });

/** The slot kinds in order, which is what the layout rule is actually about. */
const shape = (workspaces: readonly WorkspaceSummary[]) =>
  projectTileSlots(workspaces).map((slot) => slot.kind);

/** The workspace names in slot order, for the ones that hold a workspace. */
const named = (workspaces: readonly WorkspaceSummary[]) =>
  projectTileSlots(workspaces).flatMap((slot) =>
    slot.kind === 'workspace' ? [slot.workspace.name] : [],
  );

describe('projectTileSlots', () => {
  it('always offers a way to add, whatever the project holds', () => {
    for (const count of [0, 1, 2, 3, 4, 9]) {
      const workspaces = Array.from({ length: count }, (_, index) =>
        opened(`w${index}`, index),
      );
      expect(shape(workspaces)).toContain('add');
    }
  });

  it('gives every project exactly four slots', () => {
    for (const count of [0, 1, 2, 3, 4, 9]) {
      const workspaces = Array.from({ length: count }, (_, index) =>
        opened(`w${index}`, index),
      );
      expect(projectTileSlots(workspaces)).toHaveLength(4);
    }
  });

  it('puts add in the slot right after the workspaces and leaves the rest empty', () => {
    expect(shape([])).toEqual(['add', 'empty', 'empty', 'empty']);
    expect(shape([opened('a', 1)])).toEqual([
      'workspace',
      'add',
      'empty',
      'empty',
    ]);
    expect(shape([opened('a', 1), opened('b', 2)])).toEqual([
      'workspace',
      'workspace',
      'add',
      'empty',
    ]);
    expect(shape([opened('a', 1), opened('b', 2), opened('c', 3)])).toEqual([
      'workspace',
      'workspace',
      'workspace',
      'add',
    ]);
  });

  it('trades the third workspace for a "more" slot once a fourth exists', () => {
    const four = [
      opened('a', 4),
      opened('b', 3),
      opened('c', 2),
      opened('d', 1),
    ];

    expect(shape(four)).toEqual(['workspace', 'workspace', 'more', 'add']);
    // Only the two most recent survive — the third is behind "more", not dropped
    // silently from a slot that still looks like a workspace.
    expect(named(four)).toEqual(['a', 'b']);
  });

  it('orders by most recently opened', () => {
    const workspaces = [
      opened('stale', 10),
      opened('freshest', 30),
      opened('middle', 20),
    ];

    expect(named(workspaces)).toEqual(['freshest', 'middle', 'stale']);
  });

  it('sinks never-opened workspaces below opened ones, newest first', () => {
    const workspaces = [
      neverOpened('made-first', 1),
      opened('opened-once', 5),
      neverOpened('made-later', 2),
    ];

    expect(named(workspaces)).toEqual([
      'opened-once',
      'made-later',
      'made-first',
    ]);
  });

  it('leaves the caller array untouched', () => {
    const workspaces = [opened('b', 1), opened('a', 2)];
    const before = workspaces.map((entry) => entry.id);

    projectTileSlots(workspaces);

    expect(workspaces.map((entry) => entry.id)).toEqual(before);
  });
});

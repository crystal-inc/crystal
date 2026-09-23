import { describe, expect, it } from 'vitest';
import {
  advanceCheckpointActivityTargets,
  type CheckpointActivityNode,
} from '@/features/design-agent/checkpoints/checkpointActivityTargets';

const bounds = (x: number, y = 0) => ({ x, y, width: 40, height: 20 });
const node = (
  parentId: string | null,
  hash: string,
  x = 0,
): CheckpointActivityNode => ({
  parentId,
  contentHash: hash,
  bounds: bounds(x),
  visible: true,
});
const shell = {
  page: node(null, 'page'),
  hero: node('page', 'hero'),
  catalog: node('page', 'catalog', 300),
};
const initial = { runId: 'run-1', sequence: 1, nodes: shell };

describe('checkpoint activity targets', () => {
  it('moves only the region receiving a changed descendant and retains the other region anchor', () => {
    const targets = advanceCheckpointActivityTargets(null, initial);
    const next = {
      ...initial,
      sequence: 2,
      nodes: { ...shell, title: node('hero', 'title', 80) },
    };
    const moved = advanceCheckpointActivityTargets(
      { ...initial, targets },
      next,
    );
    expect(moved.hero).toEqual({
      nodeId: 'title',
      bounds: bounds(80),
      sequence: 2,
    });
    expect(moved.catalog).toEqual(targets.catalog);
    expect(
      advanceCheckpointActivityTargets(
        { ...next, targets: moved },
        { ...next, sequence: 3 },
      ),
    ).toEqual(moved);
  });
  it('tracks changed existing content and geometry rather than checkpoint count', () => {
    const before = {
      ...initial,
      nodes: {
        ...shell,
        title: node('hero', 'before', 80),
        subtitle: node('hero', 'subtitle', 120),
      },
    };
    const targets = advanceCheckpointActivityTargets(null, before);
    const after = {
      ...before,
      sequence: 2,
      nodes: { ...before.nodes, title: node('hero', 'after', 80) },
    };
    expect(
      advanceCheckpointActivityTargets({ ...before, targets }, after).hero
        ?.nodeId,
    ).toBe('title');
    expect(
      advanceCheckpointActivityTargets(
        { ...before, targets },
        {
          ...before,
          sequence: 2,
          nodes: { ...before.nodes, title: node('hero', 'before', 90) },
        },
      ).hero?.bounds.x,
    ).toBe(90);
  });
  it('resets previous anchors on a new run even when node identities repeat', () => {
    const targets = {
      hero: { nodeId: 'title', bounds: bounds(999), sequence: 10 },
    };
    const next = advanceCheckpointActivityTargets(
      { ...initial, targets },
      { ...initial, runId: 'run-2' },
    );
    expect(next.hero).toEqual({
      nodeId: 'hero',
      bounds: bounds(0),
      sequence: 1,
    });
  });
  it('drops removed or invisible anchors without inventing a replacement descendant', () => {
    const before = {
      ...initial,
      nodes: { ...shell, title: node('hero', 'title', 80) },
    };
    const targets = advanceCheckpointActivityTargets(null, before);
    expect(
      advanceCheckpointActivityTargets(
        { ...before, targets },
        { ...initial, sequence: 2 },
      ).hero,
    ).toBeUndefined();
    const hidden = {
      ...before,
      sequence: 2,
      nodes: {
        ...before.nodes,
        title: { ...before.nodes.title, visible: false },
      },
    };
    expect(
      advanceCheckpointActivityTargets({ ...before, targets }, hidden).hero,
    ).toBeUndefined();
  });
  it('does not retain a target moved to another region', () => {
    const before = {
      ...initial,
      nodes: { ...shell, title: node('hero', 'title', 80) },
    };
    const targets = advanceCheckpointActivityTargets(null, before);
    const after = {
      ...before,
      sequence: 2,
      nodes: { ...before.nodes, title: node('catalog', 'moved-title', 320) },
    };
    const moved = advanceCheckpointActivityTargets(
      { ...before, targets },
      after,
    );
    expect(moved.hero).toBeUndefined();
    expect(moved.catalog?.nodeId).toBe('title');
  });
});

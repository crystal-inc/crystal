import { describe, expect, it, vi } from 'vitest';
import {
  AccessibilityBuildScheduler,
  type AccessibilityBuildPlan,
  type AccessibilityBuildSceneReader,
} from '@/features/editor/core/accessibility/AccessibilityBuildScheduler';

/**
 * A flat scene reader: `roots` are top-level ids, `children` maps a parent id to
 * its ordered child ids. Any id absent from `children` is a leaf.
 */
function sceneReader(
  roots: readonly string[],
  children: Record<string, readonly string[]> = {},
): AccessibilityBuildSceneReader {
  const parentOf = new Map<string, string>();
  for (const [parent, childIds] of Object.entries(children)) {
    for (const child of childIds) parentOf.set(child, parent);
  }
  return {
    getRootIds: () => roots,
    getChildIds: (parentId) => children[parentId] ?? [],
    getParentId: (id) => parentOf.get(id) ?? null,
  };
}

/** A clock that advances a fixed step on every read (time passes as work runs). */
function steppingClock(stepMs: number): () => number {
  let t = 0;
  return () => (t += stepMs);
}

/** A `scheduleChunk` that queues each continuation so the test drives chunk flow. */
function chunkQueue() {
  const runs: Array<() => void> = [];
  return {
    scheduleChunk: (run: () => void) => runs.push(run),
    flushNext(): boolean {
      const run = runs.shift();
      if (!run) return false;
      run();
      return true;
    },
    get pending(): number {
      return runs.length;
    },
  };
}

describe('AccessibilityBuildScheduler', () => {
  it('materializes every node parent-first in graph order and signals completion once', () => {
    const materialized: string[] = [];
    const queue = chunkQueue();
    const onComplete = vi.fn();
    const scheduler = new AccessibilityBuildScheduler({
      now: () => 0, // never advances → one synchronous chunk
      scheduleChunk: queue.scheduleChunk,
    });

    scheduler.start({
      scene: sceneReader(['frame', 'sibling'], { frame: ['a', 'b'] }),
      priorityIds: new Set(),
      materialize: (id) => {
        materialized.push(id);
        return true;
      },
      onComplete,
    });

    expect(materialized).toEqual(['frame', 'a', 'b', 'sibling']);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(scheduler.running).toBe(false);
    expect(queue.pending).toBe(0);
  });

  it('skips the subtree of a node whose materialize returns hidden', () => {
    const materialized: string[] = [];
    const scheduler = new AccessibilityBuildScheduler({
      now: () => 0,
      scheduleChunk: () => {},
    });

    scheduler.start({
      scene: sceneReader(['visible', 'hidden', 'tail'], {
        hidden: ['hidden-child'],
        visible: ['visible-child'],
      }),
      priorityIds: new Set(),
      materialize: (id) => {
        materialized.push(id);
        return id !== 'hidden';
      },
      onComplete: () => {},
    });

    expect(materialized).toEqual([
      'visible',
      'visible-child',
      'hidden',
      'tail',
    ]);
    expect(materialized).not.toContain('hidden-child');
  });

  it('prioritizes the branch that contains a priority node before the rest in graph order', () => {
    const materialized: string[] = [];
    const scheduler = new AccessibilityBuildScheduler({
      now: () => 0,
      scheduleChunk: () => {},
    });

    scheduler.start({
      scene: sceneReader(['a', 'b', 'c'], { c: ['c-child', 'c-target'] }),
      // A DEEP priority node: its whole root branch (c) must build first.
      priorityIds: new Set(['c-target']),
      materialize: (id) => {
        materialized.push(id);
        return true;
      },
      onComplete: () => {},
    });

    expect(materialized).toEqual(['c', 'c-child', 'c-target', 'a', 'b']);
  });

  it('yields between chunks so no single chunk exceeds the time budget', () => {
    const materialized: string[] = [];
    const queue = chunkQueue();
    const onComplete = vi.fn();
    // Advances 6ms per read: after the first (always-processed) node, the budget
    // check reads elapsed 6ms (<12, second node runs), then 12ms (>=12, yield)
    // → exactly two nodes per chunk.
    const scheduler = new AccessibilityBuildScheduler({
      now: steppingClock(6),
      scheduleChunk: queue.scheduleChunk,
    });

    scheduler.start({
      scene: sceneReader(['n0', 'n1', 'n2', 'n3', 'n4']),
      priorityIds: new Set(),
      materialize: (id) => {
        materialized.push(id);
        return true;
      },
      onComplete,
    });

    // First synchronous chunk did bounded work, then yielded.
    expect(materialized).toEqual(['n0', 'n1']);
    expect(scheduler.running).toBe(true);
    expect(onComplete).not.toHaveBeenCalled();

    expect(queue.flushNext()).toBe(true);
    expect(materialized).toEqual(['n0', 'n1', 'n2', 'n3']);

    expect(queue.flushNext()).toBe(true);
    expect(materialized).toEqual(['n0', 'n1', 'n2', 'n3', 'n4']);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(scheduler.running).toBe(false);
  });

  it('cancels a superseded build so stale chunks perform no work and never complete', () => {
    const first: string[] = [];
    const second: string[] = [];
    const firstComplete = vi.fn();
    const secondComplete = vi.fn();
    const queue = chunkQueue();
    const scheduler = new AccessibilityBuildScheduler({
      now: steppingClock(6),
      scheduleChunk: queue.scheduleChunk,
    });

    const firstPlan: AccessibilityBuildPlan = {
      scene: sceneReader(['a0', 'a1', 'a2', 'a3', 'a4']),
      priorityIds: new Set(),
      materialize: (id) => {
        first.push(id);
        return true;
      },
      onComplete: firstComplete,
    };
    scheduler.start(firstPlan);
    expect(first).toEqual(['a0', 'a1']);
    expect(queue.pending).toBe(1); // first build's next chunk is queued

    // A superseding build starts before the queued chunk runs.
    scheduler.start({
      scene: sceneReader(['b0', 'b1']),
      priorityIds: new Set(),
      materialize: (id) => {
        second.push(id);
        return true;
      },
      onComplete: secondComplete,
    });
    expect(second).toEqual(['b0', 'b1']);
    expect(secondComplete).toHaveBeenCalledTimes(1);

    // Flushing the STALE first-build chunk is an inert no-op.
    queue.flushNext();
    expect(first).toEqual(['a0', 'a1']); // no further first-build work
    expect(firstComplete).not.toHaveBeenCalled();
  });

  it('cancel() stops an in-flight build without completing it', () => {
    const materialized: string[] = [];
    const onComplete = vi.fn();
    const queue = chunkQueue();
    const scheduler = new AccessibilityBuildScheduler({
      now: steppingClock(6),
      scheduleChunk: queue.scheduleChunk,
    });

    scheduler.start({
      scene: sceneReader(['n0', 'n1', 'n2', 'n3']),
      priorityIds: new Set(),
      materialize: (id) => {
        materialized.push(id);
        return true;
      },
      onComplete,
    });
    expect(materialized).toEqual(['n0', 'n1']);
    expect(scheduler.running).toBe(true);

    scheduler.cancel();
    expect(scheduler.running).toBe(false);

    queue.flushNext(); // stale continuation is a no-op
    expect(materialized).toEqual(['n0', 'n1']);
    expect(onComplete).not.toHaveBeenCalled();
  });
  it('refreshes attempt-local read state once at each live chunk boundary', () => {
    let now = 0;
    let value = 1;
    let chunkValue = 0;
    const pending: Array<() => void> = [];
    const reads: string[] = [];
    const beforeChunk = vi.fn(() => {
      chunkValue = value;
    });
    const scheduler = new AccessibilityBuildScheduler({
      now: () => now,
      scheduleChunk: (run) => pending.push(run),
    });
    scheduler.start({
      scene: sceneReader(['first', 'second']),
      priorityIds: new Set(),
      beforeChunk,
      materialize: (id) => {
        reads.push(`${id}:${chunkValue}`);
        now += 12;
        return true;
      },
      onComplete: vi.fn(),
    });
    expect(reads).toEqual(['first:1']);
    value = 2;
    pending.shift()!();
    expect(reads).toEqual(['first:1', 'second:2']);
    expect(beforeChunk).toHaveBeenCalledTimes(2);
    expect(scheduler.running).toBe(false);
  });

  it.each(['cancel', 'replace'])(
    'ignores a chunk whose preparation %s its active generation',
    (action) => {
      const writes: string[] = [];
      const onComplete = vi.fn();
      const scheduler = new AccessibilityBuildScheduler({
        now: () => 0,
        scheduleChunk: vi.fn(),
      });
      scheduler.start({
        scene: sceneReader(['stale']),
        priorityIds: new Set(),
        beforeChunk: () => {
          if (action === 'cancel') scheduler.cancel();
          else
            scheduler.start({
              scene: sceneReader(['replacement']),
              priorityIds: new Set(),
              materialize: (id) => {
                writes.push(id);
                return true;
              },
              onComplete: vi.fn(),
            });
        },
        materialize: (id) => {
          writes.push(id);
          return true;
        },
        onComplete,
      });
      expect(writes).toEqual(action === 'cancel' ? [] : ['replacement']);
      expect(onComplete).not.toHaveBeenCalled();
      expect(scheduler.running).toBe(false);
    },
  );

  it('visits a node moved under a parent it already expanded once told to revisit it', () => {
    const materialized: string[] = [];
    const queue = chunkQueue();
    const children: Record<string, string[]> = { frame: [], moved: ['leaf'] };
    const roots = ['frame', 'other', 'moved'];
    const scheduler = new AccessibilityBuildScheduler({
      now: steppingClock(6), // two nodes per chunk
      scheduleChunk: queue.scheduleChunk,
    });
    scheduler.start({
      scene: {
        getRootIds: () => roots,
        getChildIds: (parentId) => children[parentId] ?? [],
        getParentId: (id) =>
          Object.keys(children).find((parent) =>
            children[parent]!.includes(id),
          ) ?? null,
      },
      priorityIds: new Set(),
      materialize: (id) => {
        materialized.push(id);
        return true;
      },
      onComplete: () => {},
    });
    expect(materialized).toEqual(['frame', 'other']);

    // `moved` leaves its root listing for `frame`, whose children were listed.
    roots.splice(roots.indexOf('moved'), 1);
    children.frame!.push('moved');
    scheduler.revisit('moved', 'frame');
    while (queue.flushNext());

    expect(materialized).toEqual(['frame', 'other', 'moved', 'leaf']);
    expect(scheduler.running).toBe(false);
  });
});

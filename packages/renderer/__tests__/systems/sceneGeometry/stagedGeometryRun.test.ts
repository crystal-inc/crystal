import { describe, expect, it } from 'vitest';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import type { LocalSceneComponentPatch } from '@repo/engine/scene';
import type { GeometryProjectionResult } from '../../../src/systems/sceneGeometry/types';
import {
  StagedGeometryRun,
  type StagedRunHost,
} from '../../../src/systems/sceneGeometry/stagedGeometryRun';

function busy(ms: number): void {
  const until = performance.now() + ms;
  while (performance.now() < until);
}

/** A landing of `count` rects, each moved by its projection. */
function host(count: number, publishMs: (call: number) => number) {
  const nodes = new Map<string, BaseNode>();
  for (let i = 0; i < count; i += 1) {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 4, height: 4, rotation: 0 },
    });
    node.id = `n${i}`;
    nodes.set(node.id, node);
  }
  const published: string[] = [];
  let calls = 0;
  const value: StagedRunHost = {
    prepare: () => ({
      read: {
        getNode: (id) => nodes.get(id),
        getParentId: () => null,
        getChildIds: () => [],
        getRootIds: () => [...nodes.keys()],
      },
      options: {},
      unproved: () => false,
    }),
    // eslint-disable-next-line require-yield
    project: function* (): Generator<void, GeometryProjectionResult, void> {
      return {
        patches: new Map(
          [...nodes.values()].map((node) => [
            node.id,
            { transform: { ...node.components.transform, x: 7 } },
          ]),
        ),
        passes: 1,
        diagnostics: [],
        stageDurations: [],
      };
    },
    splitWrites: (_node, patch) => ({
      owned: patch as LocalSceneComponentPatch,
      unowned: null,
    }),
    owns: () => true,
    publish: (plan) => {
      busy(publishMs(calls++));
      published.push(...plan.keys());
    },
    keepPrivate: () => {},
    adopt: () => {},
    getNode: (id) => nodes.get(id),
  };
  return { value, published, order: [...nodes.keys()] };
}

describe('StagedGeometryRun', () => {
  it('writes on every step, however slow a write once was', () => {
    // The first write is slow enough that its cost per node, times the
    // smallest write, no longer fits any step's budget.
    const h = host(2000, (call) => (call === 0 ? 40 : 0));
    const run = new StagedGeometryRun(h.value, h.order);
    let steps = 0;
    let status = run.step(performance.now() + 4);
    while (status === 'more' && steps < 500) {
      const before = h.published.length;
      status = run.step(performance.now() + 4);
      steps += 1;
      if (status === 'more') expect(h.published.length).toBeGreaterThan(before);
    }
    expect(status).toBe('done');
    expect(new Set(h.published).size).toBe(2000);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createInstanceNode,
  createNode,
  type BaseNode,
} from '@repo/engine/nodes';
import type { LocalSceneComponentPatch } from '@repo/engine/scene';
import type { GeometryProjectionResult } from '../../../src/systems/sceneGeometry/types';
import {
  StagedGeometryRun,
  type StagedRunHost,
} from '../../../src/systems/sceneGeometry/stagedGeometryRun';

afterEach(() => vi.restoreAllMocks());

/** A landing of `count` rects, each moved by its projection. */
function host(count: number, spendTimePublishing: (call: number) => void) {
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
      spendTimePublishing(calls++);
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
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const h = host(2000, (call) => {
      now += call === 0 ? 40 : 0.1;
    });
    const run = new StagedGeometryRun(h.value, h.order, []);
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

  it('resolves each instance before projecting, in the first half of a step', () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const nodes = new Map<string, BaseNode>();
    for (let i = 0; i < 6; i += 1) {
      const node =
        i % 2 === 0
          ? createInstanceNode({
              transform: { x: 0, y: 0, width: 4, height: 4, rotation: 0 },
              componentSetId: 'set',
              variantId: 'variant',
            })
          : createNode('rect');
      node.id = `n${i}`;
      nodes.set(node.id, node);
    }
    const budget = 8;
    let stepStart = 0;
    const starts: number[] = [];
    const baseReads = new Map<string, number>();
    let projectedInstanceReads = 0;
    const value: StagedRunHost = {
      prepare: () => ({
        read: {
          getNode: (id) => {
            baseReads.set(id, (baseReads.get(id) ?? 0) + 1);
            if (nodes.get(id)?.components.instance) {
              starts.push(performance.now() - stepStart);
              now += 3; // an instance walk
            }
            return nodes.get(id);
          },
          getParentId: () => null,
          getChildIds: () => [],
          getRootIds: () => [...nodes.keys()],
        },
        options: {},
        unproved: () => false,
      }),
      // eslint-disable-next-line require-yield
      project: function* (
        read,
      ): Generator<void, GeometryProjectionResult, void> {
        for (const id of nodes.keys())
          if (read.getNode(id)?.components.instance)
            projectedInstanceReads += 1;
        return {
          patches: new Map(),
          passes: 1,
          diagnostics: [],
          stageDurations: [],
        };
      },
      splitWrites: () => ({ owned: null, unowned: null }),
      owns: () => true,
      publish: () => {},
      keepPrivate: () => {},
      adopt: () => {},
      getNode: (id) => nodes.get(id),
    };
    const run = new StagedGeometryRun(value, [...nodes.keys()], []);
    let status = 'more';
    for (let i = 0; status === 'more' && i < 100; i += 1) {
      now += budget;
      stepStart = performance.now();
      status = run.step(stepStart + budget);
    }
    expect(status).toBe('done');
    expect(starts).toHaveLength(3);
    for (const start of starts) expect(start).toBeLessThan(budget / 2);
    // The projection read the answers the run resolved, not new ones.
    expect(projectedInstanceReads).toBe(3);
    for (const id of ['n0', 'n2', 'n4']) expect(baseReads.get(id)).toBe(1);
  });
});

import { expect, it as example } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { createDefaultStroke } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import {
  GeometryInputLedger,
  GeometryOutputCollector,
} from '../../../src/systems/sceneGeometry/causalGeometry';

it.prop([fc.array(fc.boolean(), { maxLength: 32 }), fc.boolean()])(
  'quantity contributor ownership is order independent and requires every relevant cause',
  (ownership, reverse) => {
    const ledger = new GeometryInputLedger();
    const graph = { getNode: () => createNode('rect') };
    const indices = ownership.map((_owned, index) => index);
    if (reverse) indices.reverse();
    for (const index of indices)
      ledger.record(
        graph,
        [
          {
            kind: 'map',
            nodeId: `node-${index}`,
            path: [],
            keys: [{ key: 'transform:width', action: 'update' }],
          },
        ],
        ownership[index] ? () => true : null,
      );
    const collector = new GeometryOutputCollector(ledger);
    collector.beginStage();
    collector.report({
      nodeId: 'frame',
      field: 'width',
      inputs: indices.map((index) => ({
        nodeId: `node-${index}`,
        quantity: 'allocated-inline',
      })),
    });
    expect(collector.canPublish('frame', 'width')).toBe(
      ownership.length > 0 && ownership.every(Boolean),
    );
    expect(collector.canPublish('frame', 'height')).toBe(false);
  },
);

example(
  'bounded contributor expansion fails closed instead of replicating unbounded author sets',
  () => {
    const ledger = new GeometryInputLedger();
    const graph = { getNode: () => createNode('rect') };
    const ids = Array.from({ length: 1024 }, (_, i) => `node-${i}`);
    for (const nodeId of ids)
      ledger.record(
        graph,
        [
          {
            kind: 'map',
            nodeId,
            path: [],
            keys: [{ key: 'transform:width', action: 'update' }],
          },
        ],
        () => true,
      );
    const collector = new GeometryOutputCollector(ledger);
    collector.beginStage();
    const inputs = ids.map((nodeId) => ({
      nodeId,
      quantity: 'allocated-inline' as const,
    }));
    for (const nodeId of ids) collector.report({ nodeId, field: 'x', inputs });
    expect(ids.every((id) => !collector.canPublish(id, 'x'))).toBe(true);
  },
);

it.prop([fc.boolean()])(
  'a pending dependent output retains semantic ownership only for the completed measurement resource generation',
  (resourceChanged) => {
    const ledger = new GeometryInputLedger();
    const node = createNode('text', { transform: { height: 20 } });
    const graph = { getNode: () => node };
    ledger.record(
      graph,
      [
        {
          kind: 'map',
          nodeId: 'text',
          path: [],
          keys: [{ key: 'text:maxLines', action: 'update' }],
        },
      ],
      () => true,
    );
    const resource = {};
    const measure = (
      collector: GeometryOutputCollector,
      resourceVersion: object,
    ) => {
      collector.beginStage();
      collector.report({
        nodeId: 'text',
        field: 'height',
        value: 20,
        resourceVersion,
        inputs: [
          { nodeId: 'text', quantity: 'intrinsic-block' },
          { nodeId: 'text', quantity: 'baseline' },
        ],
      });
      collector.report({
        nodeId: 'parent',
        field: 'height',
        inputs: [{ nodeId: 'text', quantity: 'allocated-block' }],
      });
    };
    const first = new GeometryOutputCollector(ledger, graph);
    measure(first, resource);
    first.settle(new Set(['parent\0height']), new Set());
    const nextResource = resourceChanged ? {} : resource;
    for (let frame = 0; frame < 3; frame += 1) {
      const next = new GeometryOutputCollector(ledger, graph);
      measure(next, nextResource);
      expect(next.canPublish('parent', 'height')).toBe(!resourceChanged);
      next.settle(new Set(['parent\0height']), new Set());
    }
  },
);

example(
  'live partial contributors retain authority, fail closed at the bound, and reset on replacement',
  () => {
    fc.assert(
      fc.property(
        fc.array(fc.option(fc.integer({ min: 0, max: 19 }), { nil: null }), {
          minLength: 1,
          maxLength: 40,
        }),
        fc.option(fc.integer({ min: 0, max: 19 }), { nil: null }),
        (sources, revoked) => {
          const ledger = new GeometryInputLedger();
          const node = createNode('text');
          const graph = { getNode: () => node };
          const active = Array<boolean>(20).fill(true);
          const permits = active.map((_enabled, index) => () => active[index]!);
          for (const source of sources)
            ledger.record(
              graph,
              [
                {
                  kind: 'map',
                  nodeId: node.id,
                  path: ['text:doc'],
                  keys: [{ key: 'fontSize', action: 'update' }],
                },
              ],
              source === null ? null : permits[source]!,
            );
          const canPublish = () => {
            const collector = new GeometryOutputCollector(ledger);
            collector.beginStage();
            collector.report({
              nodeId: node.id,
              field: 'height',
              inputs: [{ nodeId: node.id, quantity: 'intrinsic-block' }],
            });
            return collector.canPublish(node.id, 'height');
          };
          const admitted =
            !sources.includes(null) && new Set(sources).size <= 16;
          expect(canPublish()).toBe(admitted);
          if (revoked !== null) active[revoked] = false;
          expect(canPublish()).toBe(
            admitted && (revoked === null || !sources.includes(revoked)),
          );
          ledger.record(
            graph,
            [{ kind: 'node', nodeId: node.id, action: 'update' }],
            () => true,
          );
          expect(canPublish()).toBe(true);
          ledger.dispose();
        },
      ),
      {
        numRuns: 200,
        examples: [
          [Array.from({ length: 20 }, (_, i) => i), null],
          [[0, 0, 0], 0],
          [[null, 0], null],
        ],
      },
    );
  },
);

example(
  'reactivates one quantity at its new order without reviving another quantity or retiring its newer source',
  () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      children: {
        clipContent: false,
        flexLayout: { ...DEFAULT_FLEX_LAYOUT, strokesIncludedInLayout: true },
      },
    });
    graph.addNode(frame);
    graph.insertCollectionItem(frame.id, 'strokes', {
      ...createDefaultStroke(),
      position: 'inside',
      weight: uniformValue(2),
    });
    const ledger = new GeometryInputLedger();
    ledger.bind(graph);
    let owned = false;
    let allowed = true;
    const off = graph.subscribeAll(
      (_ids, info) =>
        ledger.record(graph, info.facts, owned ? () => allowed : null),
      { causal: true },
    );
    const inline = {
      nodeId: frame.id,
      quantity: 'reservation-inline',
    } as const;
    const block = { nodeId: frame.id, quantity: 'reservation-block' } as const;
    try {
      graph.updateCollectionItem(frame.id, 'strokes', 0, {
        weight: uniformValue(3),
      });
      const stale = ledger.causes(inline)[0]!;
      ledger.acknowledge(frame.id, 'width');
      owned = true;
      graph.updateComponent(frame.id, 'transform', { width: 120 });
      graph.updateCollectionItem(frame.id, 'strokes', 0, {
        weight: uniformValue(4),
      });
      const current = ledger.causes(inline);
      expect(current.map((input) => [input.key, input.permit?.()])).toEqual([
        ['transform:width', true],
        ['stroke', true],
      ]);
      expect(
        ledger.causes(block).map((input) => [input.key, input.permit]),
      ).toEqual([['stroke', null]]);
      ledger.settle(new Set([stale]), new Set());
      expect(ledger.causes(inline)).toEqual(current);
      allowed = false;
      expect(current.map((input) => input.permit?.())).toEqual([false, false]);
      ledger.clear();
      expect(ledger.causes(inline)).toEqual([]);
    } finally {
      off();
      ledger.dispose();
      graph.destroy();
    }
  },
);

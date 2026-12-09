import { expect, it as example } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { createNode } from '@repo/engine/nodes';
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
            kind: 'field',
            nodeId: `node-${index}`,
            component: 'transform',
            field: 'width',
            replaced: true,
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
            kind: 'field',
            nodeId,
            component: 'transform',
            field: 'width',
            replaced: true,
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
          kind: 'field',
          nodeId: 'text',
          component: 'text',
          field: 'maxLines',
          replaced: true,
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
    first.settle((key) => key === 'parent\0height', new Set());
    const nextResource = resourceChanged ? {} : resource;
    for (let frame = 0; frame < 3; frame += 1) {
      const next = new GeometryOutputCollector(ledger, graph);
      measure(next, nextResource);
      expect(next.canPublish('parent', 'height')).toBe(!resourceChanged);
      next.settle((key) => key === 'parent\0height', new Set());
    }
  },
);

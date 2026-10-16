import fc from 'fast-check';
import * as Y from 'yjs';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { TRANSFORM_BASIS, SYS_ID } from '../../src/scene/keys';
import { SceneSchemaError } from '../../src/scene/errors';
import { describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { readNodePlacement } from '../../src/scene/nodePlacement';
import { rebuildNodePlacement, rebuildShadow } from '../../src/scene/shadow';

const of = (node: ReturnType<typeof createNode> | undefined) =>
  node && { parentId: node.parentId, transform: node.components.transform };

describe('authoritative node placement', () => {
  it.each([20, 80])(
    'keeps node and placement reads bounded during a %i-node transform transaction',
    (count) => {
      const doc = new Y.Doc();
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const graph = new SceneGraph(doc, nodes, Symbol('bulk-read'));
      const ids = Array.from({ length: count }, (_, index) => `node-${index}`);
      try {
        graph.batchUpdate(() => {
          for (const id of ids) graph.addNode({ ...createNode('rect'), id });
        });
        doc.transact(() => {
          for (const [index, id] of ids.entries())
            nodes.get(id)!.set('transform:x', index + 1);
          const changed = doc._transaction!.changed;
          const iterate = changed[Symbol.iterator].bind(changed);
          let scannedRows = 0;
          const scan = vi
            .spyOn(changed, Symbol.iterator)
            .mockImplementation(function* () {
              for (const row of iterate()) {
                scannedRows++;
                yield row;
              }
              return undefined;
            });
          try {
            for (const [index, id] of ids.entries()) {
              expect(graph.getNode(id)!.components.transform.x).toBe(index + 1);
              expect(readNodePlacement(graph, id)!.transform.x).toBe(index + 1);
            }
            expect(scannedRows).toBeLessThanOrEqual(count);
          } finally {
            scan.mockRestore();
          }
        });
      } finally {
        graph.destroy();
        doc.destroy();
      }
    },
  );

  it.each([1, 64])(
    'does not decode unchanged placement for %i roots while another node is written',
    (count) => {
      const doc = new Y.Doc();
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const graph = new SceneGraph(doc, nodes, Symbol('unchanged-placement'));
      const changed = createNode('rect');
      const unchanged = Array.from({ length: count }, () => createNode('rect'));
      graph.batchUpdate(() => {
        graph.addNode(changed);
        for (const node of unchanged) graph.addNode(node);
      });
      const reads = unchanged.map((node) =>
        vi.spyOn(nodes.get(node.id)!, 'get'),
      );
      try {
        graph.batchUpdate(() => {
          graph.updateComponent(changed.id, 'transform', { x: 23 });
          for (const node of unchanged) {
            const placement = readNodePlacement(graph, node.id);
            expect(placement).toEqual(of(node));
            expect(Object.isFrozen(placement?.transform)).toBe(true);
          }
          expect(
            reads.flatMap((read) =>
              read.mock.calls.filter(([key]) => key.startsWith('transform:')),
            ),
          ).toHaveLength(0);
          expect(readNodePlacement(graph, changed.id)?.transform.x).toBe(23);
        });
      } finally {
        for (const read of reads) read.mockRestore();
        graph.destroy();
        doc.destroy();
      }
    },
  );

  it.each(['beforeObserverCalls', 'shallow'] as const)(
    'reads authoritative geometry during reentrant %s callbacks',
    (boundary) => {
      for (const replace of [false, true]) {
        const doc = new Y.Doc();
        const nodes = doc.getMap<Y.Map<unknown>>('nodes');
        const graph = new SceneGraph(doc, nodes, Symbol('test'));
        const node = createNode('rect');
        graph.addNode(node);
        const raw = nodes.get(node.id)!;
        let called = false;
        const observations: {
          actualPlacement: unknown;
          expectedPlacement: unknown;
          actualNode: unknown;
          expectedNode: unknown;
        }[] = [];
        const capture = () => {
          if (called) return;
          called = true;
          doc.transact(() => {
            const source = nodes.get(node.id)!;
            observations.push({
              actualPlacement: readNodePlacement(graph, node.id),
              expectedPlacement: rebuildNodePlacement(source),
              actualNode: graph.getNode(node.id),
              expectedNode: rebuildShadow(source),
            });
          });
        };
        const shallowOwner = replace ? nodes : raw;
        if (boundary === 'beforeObserverCalls') doc.on(boundary, capture);
        else shallowOwner.observe(capture);
        try {
          doc.transact(() => {
            if (replace) {
              graph.removeNodeOnly(node.id);
              graph.addNode({
                ...node,
                name: 'replacement',
                components: {
                  ...node.components,
                  transform: {
                    ...node.components.transform,
                    x: 23,
                    width: 231,
                  },
                },
              });
            } else raw.set('transform:x', 10);
          });
          expect(called).toBe(true);
          expect(observations).toHaveLength(1);
          const [observed] = observations;
          if (!observed) throw new Error('Missing prepublication observation');
          expect(observed.actualPlacement).toEqual(observed.expectedPlacement);
          expect(observed.actualNode).toEqual(observed.expectedNode);
        } finally {
          if (boundary === 'beforeObserverCalls') doc.off(boundary, capture);
          else shallowOwner.unobserve(capture);
          graph.destroy();
          doc.destroy();
        }
      }
    },
  );

  it('shares the committed transform without decoding collections', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect');
    graph.addNode(node);
    expect(readNodePlacement(graph, node.id)).toEqual(
      of(graph.getNode(node.id)),
    );
    expect(readNodePlacement(graph, node.id)?.transform).toBe(
      graph.getNode(node.id)?.components.transform,
    );
    expect(readNodePlacement(graph, 'missing')).toBeUndefined();
    graph.destroy();
  });
  it('owns each live transform even when the node has no transaction writes', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect');
    graph.addNode(node);
    try {
      graph.batchUpdate(() => {
        const first = readNodePlacement(graph, node.id);
        if (!first) throw new Error('Missing live placement');
        expect(Reflect.set(first.transform, 'x', 999)).toBe(false);
        const second = readNodePlacement(graph, node.id);
        expect(second?.transform.x).toBe(node.components.transform.x);
        expect(second?.transform).not.toBe(first.transform);
      });
      expect(graph.getNode(node.id)?.components.transform.x).toBe(
        node.components.transform.x,
      );
    } finally {
      graph.destroy();
    }
  });

  it('validates preceding canonical basis replacements during live reads', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const graph = new SceneGraph(doc, nodes, Symbol('live-basis'));
    const node = createNode('rect');
    graph.addNode(node);
    const raw = nodes.get(node.id)!;
    try {
      graph.batchUpdate(() => {
        raw.set(TRANSFORM_BASIS, { rotation: 37, skew: 12 });
        expect(readNodePlacement(graph, node.id)?.transform.rotation).toBe(37);
        expect(readNodePlacement(graph, node.id)?.transform.skew).toBe(12);
        raw.set(TRANSFORM_BASIS, { rotation: 37, skew: 90 });
        expect(() => readNodePlacement(graph, node.id)).toThrow(
          SceneSchemaError,
        );
        raw.set(TRANSFORM_BASIS, { rotation: 37, skew: 12 });
      });
    } finally {
      graph.destroy();
      doc.destroy();
    }
  });

  it('sees preceding transform/reparent/add/remove writes in one batch', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect');
    const parent = createNode('frame');
    graph.addNode(node);
    graph.addNode(parent);
    graph.batchUpdate(() => {
      graph.updateComponent(node.id, 'transform', {
        x: 17,
        y: 23,
        rotation: 40,
        skew: 12,
        flipHorizontal: true,
      });
      graph.moveNode(node.id, parent.id);
      expect(readNodePlacement(graph, node.id)).toEqual(
        of(graph.getNode(node.id)),
      );
      const fresh = createNode('ellipse');
      graph.addNode(fresh, parent.id);
      expect(readNodePlacement(graph, fresh.id)).toEqual(
        of(graph.getNode(fresh.id)),
      );
      graph.removeNodeOnly(fresh.id);
      expect(readNodePlacement(graph, fresh.id)).toBeUndefined();
      graph.removeNodeOnly(node.id);
      graph.addNode({
        ...node,
        components: {
          ...node.components,
          transform: { ...node.components.transform, x: 91 },
        },
      });
      expect(readNodePlacement(graph, node.id)).toEqual(
        of(graph.getNode(node.id)),
      );
    });
    graph.destroy();
  });
  it('returns the rebuilt canonical transform in observer fan-out', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect');
    graph.addNode(node);
    let observed = false;
    const unsubscribe = graph.subscribeNode(node.id, (value) => {
      observed = true;
      expect(readNodePlacement(graph, node.id)?.transform).toBe(
        value?.components.transform,
      );
    });
    graph.updateComponent(node.id, 'transform', { x: 12 });
    expect(observed).toBe(true);
    unsubscribe();
    graph.destroy();
  });
  it('does not inspect nested appearance data when only geometry is requested', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect');
    graph.addNode(node);
    graph.batchUpdate(() => {
      graph.updateCollectionItem(node.id, 'fills', 0, { opacity: 0.5 });
      const full = vi.spyOn(graph, 'getNode');
      expect(readNodePlacement(graph, node.id)?.transform.x).toBe(0);
      expect(full).not.toHaveBeenCalled();
      full.mockRestore();
    });
    graph.destroy();
  });
  it('falls back through a graph implementation without the narrow capability', () => {
    const node = createNode('rect');
    const getNode = vi.fn(() => node);
    expect(readNodePlacement({ getNode }, node.id)).toEqual(of(node));
    expect(getNode).toHaveBeenCalledWith(node.id);
  });
  it('reads an available placement method once and preserves its receiver', () => {
    const node = createNode('rect');
    const placement = of(node);
    let lookups = 0;
    const getNode = vi.fn(() => node);
    const graph = {
      getNode,
      get getNodePlacement() {
        lookups++;
        return function (this: { getNode: typeof getNode }, id: string) {
          expect(this).toBe(graph);
          return id === node.id ? placement : undefined;
        };
      },
    };
    expect(readNodePlacement(graph, node.id)).toBe(placement);
    expect(lookups).toBe(1);
    expect(readNodePlacement(graph, 'missing')).toBeUndefined();
    expect(lookups).toBe(2);
    expect(getNode).not.toHaveBeenCalled();
  });
  it('matches full reads after arbitrary geometry writes for every shape family', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          'rect',
          'ellipse',
          'frame',
          'path',
          'polygon',
          'star',
          'line',
          'arrow',
          'image',
          'text',
          'group',
          'section',
        ),
        fc.array(
          fc.record({
            x: fc.integer({ min: -10000, max: 10000 }),
            y: fc.integer({ min: -10000, max: 10000 }),
            width: fc.integer({ min: 1, max: 500 }),
            height: fc.integer({ min: 1, max: 500 }),
            rotation: fc.integer({ min: -179, max: 179 }),
            skew: fc.integer({ min: -70, max: 70 }),
            flipHorizontal: fc.boolean(),
          }),
          { minLength: 1, maxLength: 12 },
        ),
        (type, patches) => {
          const graph = createStandaloneSceneGraph(),
            node = createNode(type);
          graph.addNode(node);
          try {
            graph.batchUpdate(() => {
              for (const patch of patches) {
                graph.updateComponent(node.id, 'transform', patch);
                expect(readNodePlacement(graph, node.id)).toEqual(
                  of(graph.getNode(node.id)),
                );
              }
            });
          } finally {
            graph.destroy();
          }
        },
      ),
      { numRuns: 200, seed: 20261002 },
    );
  });
  it('preserves malformed geometry rejection and missing identity behavior', () => {
    const doc = new Y.Doc(),
      nodes = doc.getMap<Y.Map<unknown>>('nodes'),
      graph = new SceneGraph(doc, nodes, Symbol('test'));
    const node = createNode('rect');
    graph.addNode(node);
    try {
      doc.transact(() => {
        nodes.get(node.id)!.set(TRANSFORM_BASIS, { rotation: 0, skew: 90 });
        expect(() => readNodePlacement(graph, node.id)).toThrow(
          SceneSchemaError,
        );
        expect(() => graph.getNode(node.id)).toThrow(SceneSchemaError);
        nodes.get(node.id)!.set(TRANSFORM_BASIS, { rotation: 0, skew: 0 });
        nodes.get(node.id)!.delete(SYS_ID);
        expect(readNodePlacement(graph, node.id)).toBeUndefined();
        nodes.get(node.id)!.set(SYS_ID, node.id);
      });
    } finally {
      graph.destroy();
      doc.destroy();
    }
  });
});

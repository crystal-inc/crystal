import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { ownPrototype, withOwnPrototype } from '../../src/scene/ownPrototype';
import { PROTOTYPE, componentPrefixOf } from '../../src/scene/keys';
import type {
  PrototypeComponent,
  PrototypeInteraction,
} from '../../src/nodes/prototype';
import { createNode } from '../../src/nodes/factory';
import { deepCloneForest } from '../../src/scene/componentHelpers';
import { prepareDuplicateForest } from '../../src/operations/duplicateNodes';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
  validateInstanceOverride,
} from '../../src/serialization';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';

const ORIGIN = Symbol('prototype-component-test');

const go = (id: string, frameId: string): PrototypeInteraction => ({
  id,
  trigger: { kind: 'click' },
  action: {
    kind: 'navigate',
    frameId,
    transition: { kind: 'dissolve', durationMs: 200, easing: 'ease-out' },
  },
});
const back: PrototypeInteraction = {
  id: 'b',
  trigger: { kind: 'click' },
  action: { kind: 'back' },
};

function rawGraph() {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  return { doc, nodes, graph: new SceneGraph(doc, nodes, ORIGIN) };
}

describe('prototype component storage', () => {
  it('maps the stored key to the prototype component', () => {
    expect(componentPrefixOf(PROTOTYPE)).toBe('prototype');
  });

  it('adds, reads, updates and removes the component as ONE stored value', () => {
    const { nodes, graph } = rawGraph();
    const value: PrototypeComponent = {
      interactions: [go('a', 'home')],
      flowStart: { name: 'Main' },
    };
    const n = createTestNode('rect', { prototype: value });
    graph.addNode(n);
    expect(graph.getNode(n.id)?.components.prototype).toEqual(value);
    expect(nodes.get(n.id)!.get(PROTOTYPE)).toEqual(value);
    expect(
      [...nodes.get(n.id)!.keys()].filter((k) => k.startsWith('prototype')),
    ).toEqual([PROTOTYPE]);

    graph.updateComponent(n.id, 'prototype', { interactions: [back] });
    expect(graph.getNode(n.id)?.components.prototype).toEqual({
      interactions: [back],
      flowStart: { name: 'Main' },
    });
    graph.updateComponent(n.id, 'prototype', { flowStart: undefined });
    expect(graph.getNode(n.id)?.components.prototype).toEqual({
      interactions: [back],
    });

    graph.removeComponent(n.id, 'prototype');
    expect(graph.getNode(n.id)?.components).not.toHaveProperty('prototype');
    expect(nodes.get(n.id)!.has(PROTOTYPE)).toBe(false);
  });

  it('reports a prototype write as touching only the prototype component', () => {
    const graph = createStandaloneSceneGraph();
    const n = createTestNode('rect', { prototype: { interactions: [back] } });
    graph.addNode(n);
    graph.getRecentNodeChanges();
    graph.updateComponent(n.id, 'prototype', { interactions: [go('a', 'x')] });
    expect(graph.getRecentNodeChanges().get(n.id)?.touched).toEqual(
      new Set(['prototype']),
    );
  });

  it('stores an empty component as absent', () => {
    const { nodes, graph } = rawGraph();
    const n = createTestNode('rect', { prototype: { interactions: [back] } });
    graph.addNode(n);
    graph.updateComponent(n.id, 'prototype', { interactions: [] });
    expect(graph.getNode(n.id)?.components).not.toHaveProperty('prototype');
    expect(nodes.get(n.id)!.has(PROTOTYPE)).toBe(false);
    const fresh = createTestNode('rect', { prototype: { interactions: [] } });
    graph.addNode(fresh);
    expect(nodes.get(fresh.id)!.has(PROTOTYPE)).toBe(false);
  });

  it('refuses a non-canonical component before writing anything', () => {
    const { nodes, graph } = rawGraph();
    const n = createTestNode('rect', { prototype: { interactions: [back] } });
    graph.addNode(n);
    expect(() =>
      graph.updateComponent(n.id, 'prototype', {
        interactions: [back, { ...back }],
      }),
    ).toThrow(/duplicate id/);
    expect(() =>
      graph.addNode(
        createTestNode('rect', {
          prototype: { interactions: [{ ...back, id: '' }] },
        }),
      ),
    ).toThrow(/prototype/);
    expect(nodes.get(n.id)!.get(PROTOTYPE)).toEqual({ interactions: [back] });
  });

  it('reads untrusted stored data repaired, and nothing valid as absent', () => {
    const { doc, nodes, graph } = rawGraph();
    const n = createTestNode('rect');
    graph.addNode(n);
    const yNode = nodes.get(n.id)!;
    doc.transact(() =>
      yNode.set(PROTOTYPE, { interactions: [back, { id: 'x' }], extra: 1 }),
    );
    expect(graph.getNode(n.id)?.components.prototype).toEqual({
      interactions: [back],
    });
    doc.transact(() => yNode.set(PROTOTYPE, 'garbage'));
    expect(graph.getNode(n.id)?.components).not.toHaveProperty('prototype');
  });

  it('converges concurrent writes to one value: the last writer wins the whole component', () => {
    const leftDoc = new Y.Doc();
    const left = new SceneGraph(
      leftDoc,
      leftDoc.getMap<Y.Map<unknown>>('nodes'),
      ORIGIN,
    );
    const seed = createTestNode('rect', {
      prototype: { interactions: [back] },
    });
    left.addNode(seed);
    const rightDoc = new Y.Doc();
    Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));
    const right = new SceneGraph(
      rightDoc,
      rightDoc.getMap<Y.Map<unknown>>('nodes'),
      ORIGIN,
    );
    left.updateComponent(seed.id, 'prototype', {
      interactions: [go('l', 'a')],
    });
    right.updateComponent(seed.id, 'prototype', {
      interactions: [go('r', 'b')],
    });
    const l = Y.encodeStateAsUpdate(leftDoc);
    const r = Y.encodeStateAsUpdate(rightDoc);
    Y.applyUpdate(leftDoc, r);
    Y.applyUpdate(rightDoc, l);
    expect(left.getNode(seed.id)?.components.prototype).toEqual(
      right.getNode(seed.id)?.components.prototype,
    );
  });
});

describe('prototype targets in a copied forest', () => {
  it('deepCloneForest follows a target copied with it and keeps one outside it', () => {
    const graph = createStandaloneSceneGraph();
    const inside = createNode('frame');
    const outside = createNode('frame');
    const button = createNode('rect', {
      prototype: {
        interactions: [go('a', inside.id), go('o', outside.id), back],
      },
    });
    graph.addNode(inside);
    graph.addNode(outside);
    graph.addNode(button);
    const [buttonCopy, insideCopy] = deepCloneForest(
      graph,
      [button.id, inside.id],
      'independent',
    );
    const targets = buttonCopy![0]!.components.prototype!.interactions.map(
      (i) => ('frameId' in i.action ? i.action.frameId : null),
    );
    expect(targets).toEqual([insideCopy![0]!.id, outside.id, null]);
    expect(
      graph.getNode(button.id)!.components.prototype!.interactions[0]!.action,
    ).toEqual(go('a', inside.id).action);
  });

  it('duplicating a forest writes the remapped targets', () => {
    const graph = createStandaloneSceneGraph();
    const screen = createNode('frame');
    const button = createNode('rect', {
      prototype: { interactions: [go('a', screen.id)] },
    });
    graph.addNode(screen);
    graph.addNode(button);
    const result = prepareDuplicateForest(graph, [button.id, screen.id]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.prepared.materialize(graph, new Map()).ok).toBe(true);
    const [buttonCopy, screenCopy] = result.prepared.roots;
    const copied = graph.getNode(buttonCopy!.resultId)!.components.prototype!
      .interactions[0]!;
    expect(copied.action).toMatchObject({ frameId: screenCopy!.resultId });
  });

  it("an instance's own prototype (a root override) follows the copy too", () => {
    const graph = createStandaloneSceneGraph();
    const screen = createNode('frame');
    const outside = createNode('frame');
    graph.addNode(screen);
    graph.addNode(outside);
    const chip = {
      ...createTestNode('frame', {
        instance: { componentSetId: 'set', variantId: 'variant' },
        instanceOverrides: {
          properties: [
            {
              layerPath: [],
              property: {
                kind: 'component-field',
                component: 'prototype',
                path: ['interactions'],
              },
              value: {
                kind: 'value',
                value: [go('a', screen.id), go('o', outside.id), back],
              },
            },
          ],
        },
      }),
      id: 'chip',
    };
    graph.addNode(chip);
    const [chipCopy, screenCopy] = deepCloneForest(
      graph,
      ['chip', screen.id],
      'independent',
    );
    const value = chipCopy![0]!.components.instanceOverrides!.properties[0]!
      .value as unknown as { value: PrototypeInteraction[] };
    expect(
      value.value.map((i) => ('frameId' in i.action ? i.action.frameId : null)),
    ).toEqual([screenCopy![0]!.id, outside.id, null]);
  });
});

describe('where a node keeps its own prototype', () => {
  const own: PrototypeComponent = {
    interactions: [back],
    flowStart: { name: 'Main' },
  };

  it('a node: its component; an instance: its root overrides', () => {
    expect(
      ownPrototype(createNode('rect', { prototype: own }).components),
    ).toBe(own);
    const { components } = createTestNode('frame', {
      instance: { componentSetId: 'set', variantId: 'variant' },
      instanceOverrides: { properties: withOwnPrototype([], own) },
    });
    expect(components.prototype).toBeUndefined();
    expect(ownPrototype(components)).toEqual(own);
  });

  it('replaces only its own entries, and clearing it leaves none', () => {
    const layer = {
      layerPath: ['title'],
      property: { kind: 'component-field', component: 'prototype' },
    } as never;
    const written = withOwnPrototype([layer], own);
    expect(written).toHaveLength(3);
    expect(withOwnPrototype(written, { interactions: [back] })).toHaveLength(2);
    expect(withOwnPrototype(written, undefined)).toEqual([layer]);
  });
});

describe('prototype in the native snapshot', () => {
  it('round-trips and rejects a non-canonical value at the boundary', () => {
    const graph = createStandaloneSceneGraph();
    const value: PrototypeComponent = {
      interactions: [go('a', 'missing-frame')],
      flowStart: { name: 'Main' },
    };
    const n = createNode('frame', { prototype: value });
    graph.addNode(n);
    const encoded = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, [n.id])),
    );
    expect(
      decodeNativeSceneSnapshot(encoded).getNode(n.id)?.components.prototype,
    ).toEqual(value);
    encoded.nodes[0].components.prototype.interactions[0].trigger = {
      kind: 'hover',
    };
    expect(() => decodeNativeSceneSnapshot(encoded)).toThrow(
      /prototype\.interactions\[0\]/,
    );
    encoded.nodes[0].components.prototype = { interactions: [] };
    expect(() => decodeNativeSceneSnapshot(encoded)).toThrow(
      /prototype is empty/,
    );
    encoded.nodes[0].components.prototype = {
      interactions: [],
      flowStart: { name: ' Main' },
    };
    expect(() => decodeNativeSceneSnapshot(encoded)).toThrow(/trimmed/);
  });

  it("rejects a non-canonical value of an instance's own prototype", () => {
    const override = (path: string, value: unknown) => ({
      layerPath: [],
      property: {
        kind: 'component-field',
        component: 'prototype',
        path: [path],
      },
      value: { kind: 'value', value },
    });
    const check = (path: string, value: unknown) => () =>
      validateInstanceOverride(override(path, value), 'override');
    expect(check('interactions', [go('a', 'detail')])).not.toThrow();
    expect(check('interactions', [])).not.toThrow();
    expect(check('flowStart', { name: 'Main' })).not.toThrow();
    expect(
      check('interactions', [{ id: 'a', trigger: { kind: 'click' } }]),
    ).toThrow(/override\.value\.interactions\[0\]/);
    expect(check('interactions', 'nonsense')).toThrow(/must be an array/);
    expect(check('flowStart', { name: ' Main' })).toThrow(/trimmed/);
  });
});

import { solidFill } from '@repo/paint';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '../../src/scene/SceneGraph';
import {
  componentLayerId,
  instanceOverrideKey,
  materializeInstancePropertyOverrides,
  normalizeInstancePropertyOverrides,
  type InstancePropertyOverride,
} from '../../src/scene';
import {
  INSTANCE_OVERRIDE_ENTRY_PREFIX,
  INSTANCE_OVERRIDES_PRESENT,
  INSTANCE_OVERRIDES_PROPERTIES,
  INSTANCE_OVERRIDES_RANGE_ANCHOR_PREFIX,
} from '../../src/scene/keys';
import {
  captureTextRange,
  createStandaloneTextFragment,
  textRangeId,
} from '../../src/nodes';
import type { BaseNode } from '../../src/nodes/types';

const ORIGIN = Symbol('instance-override-records-test');
const title = componentLayerId('title');
const body = componentLayerId('body');

function instance(properties?: readonly InstancePropertyOverride[]): BaseNode {
  return {
    id: 'i',
    type: 'frame',
    name: 'Card',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      instance: { componentSetId: 'set', variantId: 'variant' },
      ...(properties ? { instanceOverrides: { properties } } : {}),
    },
  };
}

function graphOn(doc: Y.Doc): SceneGraph {
  return new SceneGraph(doc, doc.getMap<Y.Map<unknown>>('nodes'), ORIGIN);
}

function peers(properties: readonly InstancePropertyOverride[] = []) {
  const leftDoc = new Y.Doc();
  const left = graphOn(leftDoc);
  left.addNode(instance(properties));
  const rightDoc = new Y.Doc();
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));
  return { leftDoc, left, rightDoc, right: graphOn(rightDoc) };
}

function sync(leftDoc: Y.Doc, rightDoc: Y.Doc): void {
  const leftUpdate = Y.encodeStateAsUpdate(leftDoc);
  const rightUpdate = Y.encodeStateAsUpdate(rightDoc);
  Y.applyUpdate(leftDoc, rightUpdate);
  Y.applyUpdate(rightDoc, leftUpdate);
}

function opacity(layer: string, value: number): InstancePropertyOverride {
  return {
    layerPath: [layer],
    property: {
      kind: 'component-field',
      component: 'appearance',
      path: ['opacity'],
    },
    value: { kind: 'value', value },
  } as unknown as InstancePropertyOverride;
}

function rootName(name: string): InstancePropertyOverride {
  return {
    layerPath: [],
    property: { kind: 'node-field', field: 'name' },
    value: { kind: 'value', value: name },
  } as unknown as InstancePropertyOverride;
}

function overridesOf(graph: SceneGraph) {
  return graph.getNode('i')?.components.instanceOverrides?.properties;
}

function yNodeOf(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap<Y.Map<unknown>>('nodes').get('i')!;
}

describe('per-override instance override storage', () => {
  it('keeps concurrent overrides of two layers of one instance', () => {
    const p = peers();
    p.left.updateComponent('i', 'instanceOverrides', {
      properties: [opacity(title, 0.5)],
    });
    p.right.updateComponent('i', 'instanceOverrides', {
      properties: [opacity(body, 0.25)],
    });
    sync(p.leftDoc, p.rightDoc);
    for (const graph of [p.left, p.right]) {
      expect(overridesOf(graph)).toEqual(
        normalizeInstancePropertyOverrides([
          opacity(body, 0.25),
          opacity(title, 0.5),
        ]),
      );
    }
  });

  it('merges a concurrent removal of one override with an edit of another', () => {
    const p = peers([opacity(title, 0.5), opacity(body, 0.25)]);
    p.left.updateComponent('i', 'instanceOverrides', {
      properties: [opacity(body, 0.25)],
    });
    p.right.updateComponent('i', 'instanceOverrides', {
      properties: [opacity(title, 0.5), opacity(body, 0.75)],
    });
    sync(p.leftDoc, p.rightDoc);
    expect(overridesOf(p.left)).toEqual([opacity(body, 0.75)]);
    expect(overridesOf(p.right)).toEqual([opacity(body, 0.75)]);
  });

  it('keeps an override a peer writes while another peer removes the component', () => {
    const p = peers([opacity(title, 0.5)]);
    p.left.removeComponent('i', 'instanceOverrides');
    p.right.updateComponent('i', 'instanceOverrides', {
      properties: [opacity(title, 0.5), opacity(body, 0.25)],
    });
    sync(p.leftDoc, p.rightDoc);
    for (const graph of [p.left, p.right])
      expect(overridesOf(graph)).toEqual([opacity(body, 0.25)]);
  });

  it('stores one key per override and an explicit empty component', () => {
    const doc = new Y.Doc();
    const graph = graphOn(doc);
    graph.addNode(instance([opacity(title, 0.5)]));
    const yNode = yNodeOf(doc);
    expect(yNode.has(INSTANCE_OVERRIDES_PROPERTIES)).toBe(false);
    expect(
      yNode.get(
        `${INSTANCE_OVERRIDE_ENTRY_PREFIX}${instanceOverrideKey([title], opacity(title, 0.5).property)}`,
      ),
    ).toEqual(opacity(title, 0.5));
    graph.updateComponent('i', 'instanceOverrides', { properties: [] });
    expect(overridesOf(graph)).toEqual([]);
    expect(yNode.get(INSTANCE_OVERRIDES_PRESENT)).toBe(true);
    graph.removeComponent('i', 'instanceOverrides');
    expect(graph.getNode('i')?.components.instanceOverrides).toBeUndefined();
    expect(
      [...yNode.keys()].filter((key) => key.startsWith('instanceOverrides:')),
    ).toEqual([]);
  });

  it('reads a legacy single-array document verbatim and migrates it on write', () => {
    const doc = new Y.Doc();
    const graph = graphOn(doc);
    graph.addNode(instance());
    // Unnormalized order and a root name, exactly as an older client stored it.
    const legacy = [opacity(title, 0.5), rootName('Hero'), opacity(body, 0.25)];
    doc.transact(() =>
      yNodeOf(doc).set(INSTANCE_OVERRIDES_PROPERTIES, structuredClone(legacy)),
    );
    expect(overridesOf(graph)).toEqual(legacy);
    expect([...graph.getNodeNames()]).toEqual(['Hero']);

    graph.updateComponent('i', 'instanceOverrides', {
      properties: [...legacy, opacity(title, 0.9)],
    });
    const yNode = yNodeOf(doc);
    expect(yNode.has(INSTANCE_OVERRIDES_PROPERTIES)).toBe(false);
    expect(overridesOf(graph)).toEqual(
      normalizeInstancePropertyOverrides([
        rootName('Hero'),
        opacity(body, 0.25),
        opacity(title, 0.9),
      ]),
    );
    expect([...graph.getNodeNames()]).toEqual(['Hero']);
  });

  it('folds an array written by an older client after migration under the entries', () => {
    const p = peers([opacity(title, 0.5)]);
    // An older peer only knows the single array; it writes its own view.
    p.rightDoc.transact(() =>
      yNodeOf(p.rightDoc).set(INSTANCE_OVERRIDES_PROPERTIES, [
        opacity(body, 0.25),
        opacity(title, 0.1),
      ]),
    );
    sync(p.leftDoc, p.rightDoc);
    const merged = overridesOf(p.left)!;
    // The per-override entry wins over the array for the same address.
    expect(merged).toContainEqual(opacity(title, 0.5));
    expect(merged).toContainEqual(opacity(body, 0.25));
    expect(merged).toHaveLength(2);
    expect(overridesOf(p.right)).toEqual(merged);
  });

  it('persists override text ranges by id, keeping the CRDT anchor out of the entry', () => {
    const source = createStandaloneTextFragment({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'redblue' }] },
      ],
    });
    const range = captureTextRange(source, { from: 1, to: 4 });
    const override = {
      layerPath: [title],
      property: { kind: 'text-field', field: 'fills', range },
      value: { kind: 'value', value: [solidFill({ r: 0, g: 1, b: 0, a: 1 })] },
    } as unknown as InstancePropertyOverride;
    const doc = new Y.Doc();
    const graph = graphOn(doc);
    graph.addNode(instance([override]));
    const yNode = yNodeOf(doc);
    const id = textRangeId(range.anchor!);
    const stored = yNode.get(
      `${INSTANCE_OVERRIDE_ENTRY_PREFIX}${instanceOverrideKey([title], override.property)}`,
    ) as InstancePropertyOverride;
    expect(stored.property).toEqual({
      kind: 'text-field',
      field: 'fills',
      range: { from: 1, to: 4, id },
    });
    expect(yNode.get(`${INSTANCE_OVERRIDES_RANGE_ANCHOR_PREFIX}${id}`)).toBe(
      range.anchor,
    );
    // The in-memory value round-trips exactly.
    expect(overridesOf(graph)).toEqual([override]);
    // Removing the override drops its anchor too.
    graph.updateComponent('i', 'instanceOverrides', { properties: [] });
    expect(yNode.has(`${INSTANCE_OVERRIDES_RANGE_ANCHOR_PREFIX}${id}`)).toBe(
      false,
    );
  });

  describe('an own prototype a peer stored malformed', () => {
    const address = (field: string) => ({
      layerPath: [],
      property: {
        kind: 'component-field',
        component: 'prototype',
        path: [field],
      },
    });
    const click = {
      id: 'ok',
      trigger: { kind: 'click' },
      action: { kind: 'back' },
    };
    function reading(field: string, value: unknown) {
      const doc = new Y.Doc();
      const graph = graphOn(doc);
      graph.addNode(instance([rootName('Card')]));
      const override = {
        ...address(field),
        value,
      } as unknown as InstancePropertyOverride;
      yNodeOf(doc).set(
        `${INSTANCE_OVERRIDE_ENTRY_PREFIX}${instanceOverrideKey([], override.property)}`,
        override,
      );
      const node = graph.getNode('i')!;
      return {
        stored: node.components.instanceOverrides!.properties.filter(
          ({ property }) => property.kind === 'component-field',
        ),
        prototype: materializeInstancePropertyOverrides(
          node,
          [],
          node.components.instanceOverrides!.properties,
        ).components.prototype,
      };
    }

    it('keeps the valid interactions and drops the rest', () => {
      const { prototype } = reading('interactions', {
        kind: 'value',
        value: [{ id: 'bad', trigger: { kind: 'click' } }, click],
      });
      expect(prototype).toEqual({ interactions: [click] });
    });

    it.each([
      ['interactions', { kind: 'value', value: 'nonsense' }],
      ['interactions', { kind: 'value', value: [{ id: 'bad' }] }],
      ['interactions', { kind: 'value' }],
      ['interactions', null],
      ['flowStart', { kind: 'value', value: { name: 12 } }],
      ['elsewhere', { kind: 'value', value: [] }],
    ])('reads %s holding %j as no override', (field, value) => {
      expect(reading(field, value)).toEqual({
        stored: [],
        prototype: undefined,
      });
    });

    it('reads an absent interactions list as an empty one', () => {
      expect(reading('interactions', { kind: 'absent' }).prototype).toEqual({
        interactions: [],
      });
    });

    it('returns a canonical value as it is stored', () => {
      const value = { kind: 'value', value: [click] };
      expect(reading('interactions', value).stored).toEqual([
        { ...address('interactions'), value },
      ]);
    });
  });
});

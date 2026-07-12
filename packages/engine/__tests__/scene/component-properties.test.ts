import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { cloneNode } from '../../src/nodes/clone';
import type {
  BaseNode,
  ComponentPropertyDef,
  ComponentPropertyDefsComponent,
  ComponentPropertyRefsComponent,
  ComponentPropertiesComponent,
} from '../../src/nodes/types';
import {
  COMPONENT_PROPERTIES,
  COMPONENT_PROPERTY_DEFS,
  COMPONENT_PROPERTY_REF_CHARACTERS,
  COMPONENT_PROPERTY_REF_MAIN_COMPONENT,
  COMPONENT_PROPERTY_REF_VISIBLE,
} from '../../src/scene/keys';

const ORIGIN = Symbol('test-origin');

function freshGraph() {
  const ydoc = new Y.Doc();
  const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(ydoc, yNodes, ORIGIN);
  return { ydoc, yNodes, graph };
}

/** A fresh SceneGraph over the SAME Y state — cold-rebuilds every shadow from
 *  raw Y.Maps (the constructor loops yNodes → rebuildShadow), so reading a node
 *  off it proves the data survives a persistence round-trip. */
function reopen(ydoc: Y.Doc, yNodes: Y.Map<Y.Map<unknown>>): SceneGraph {
  return new SceneGraph(ydoc, yNodes, ORIGIN);
}

function makeFrame(id: string, extra: Partial<BaseNode['components']> = {}): BaseNode {
  return {
    id,
    type: 'frame',
    name: 'Frame',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      ...extra,
    },
  };
}

const DEFS: ComponentPropertyDef[] = [
  { id: 'p1', name: 'Size', type: 'variant', defaultValue: 'Small', variantOptions: ['Small', 'Large'] },
  { id: 'p2', name: 'Show icon', type: 'boolean', defaultValue: true },
  { id: 'p3', name: 'Label', type: 'text', defaultValue: 'Button' },
  { id: 'p4', name: 'Icon', type: 'instanceSwap', defaultValue: 'set-1', preferredValues: ['set-1', 'set-2'] },
];

// ── componentPropertyDefs — independently mergeable CRDT entries ────────

describe('componentPropertyDefs (independently mergeable entries on the componentSet)', () => {
  it('round-trips addNode → Y.Map → shadow', () => {
    const { graph } = freshGraph();
    graph.addNode(makeFrame('set', { componentPropertyDefs: { definitions: DEFS } }));
    expect(graph.getNode('set')?.components.componentPropertyDefs?.definitions).toEqual(DEFS);
  });

  it('updateComponent replaces the visible definition collection', () => {
    const { graph } = freshGraph();
    graph.addNode(makeFrame('set', { componentPropertyDefs: { definitions: DEFS } }));
    const next: ComponentPropertyDefsComponent = { definitions: [DEFS[1]!] };
    graph.updateComponent('set', 'componentPropertyDefs', next);
    expect(graph.getNode('set')?.components.componentPropertyDefs?.definitions).toEqual([DEFS[1]!]);
  });

  it('removeComponent drops it', () => {
    const { graph, yNodes } = freshGraph();
    graph.addNode(makeFrame('set', { componentPropertyDefs: { definitions: DEFS } }));
    graph.removeComponent('set', 'componentPropertyDefs');
    expect(graph.getNode('set')?.components.componentPropertyDefs).toBeUndefined();
    expect(yNodes.get('set')?.has(COMPONENT_PROPERTY_DEFS)).toBe(false);
  });

  it('persists across a shadow rebuild (CRDT persistence)', () => {
    const { graph, ydoc, yNodes } = freshGraph();
    graph.addNode(makeFrame('set', { componentPropertyDefs: { definitions: DEFS } }));
    const reopened = reopen(ydoc, yNodes);
    expect(reopened.getNode('set')?.components.componentPropertyDefs?.definitions).toEqual(DEFS);
  });

  it('round-trips an explicitly empty definition collection', () => {
    const { graph } = freshGraph();
    graph.addNode(makeFrame('set', {
      componentSet: { defaultVariantId: '' },
      componentPropertyDefs: { definitions: [] },
    }));

    expect(graph.getNode('set')?.components.componentPropertyDefs).toEqual({ definitions: [] });
  });

  it('merges concurrent additions to different definition ids', () => {
    const left = freshGraph();
    left.graph.addNode(makeFrame('set', {
      componentSet: { defaultVariantId: '' },
    }));

    const rightDoc = new Y.Doc();
    Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(left.ydoc));
    const rightNodes = rightDoc.getMap<Y.Map<unknown>>('nodes');
    const rightGraph = new SceneGraph(rightDoc, rightNodes, ORIGIN);

    left.graph.updateComponent('set', 'componentPropertyDefs', {
      definitions: [{ id: 'left', name: 'Left', type: 'boolean', defaultValue: true }],
    });
    rightGraph.updateComponent('set', 'componentPropertyDefs', {
      definitions: [{ id: 'right', name: 'Right', type: 'text', defaultValue: 'R' }],
    });

    const leftUpdate = Y.encodeStateAsUpdate(left.ydoc);
    const rightUpdate = Y.encodeStateAsUpdate(rightDoc);
    Y.applyUpdate(left.ydoc, rightUpdate);
    Y.applyUpdate(rightDoc, leftUpdate);

    expect(
      left.graph.getNode('set')?.components.componentPropertyDefs?.definitions.map((d) => d.id).sort(),
    ).toEqual(['left', 'right']);
    expect(
      rightGraph.getNode('set')?.components.componentPropertyDefs?.definitions.map((d) => d.id).sort(),
    ).toEqual(['left', 'right']);
  });

  it('merges concurrent first writes while migrating a legacy JSON-array carrier', () => {
    const left = freshGraph();
    left.graph.addNode(makeFrame('set', { componentSet: { defaultVariantId: '' } }));
    // Simulate a persisted pre-keyed document.
    left.ydoc.transact(() => {
      left.yNodes.get('set')!.set(COMPONENT_PROPERTY_DEFS, [DEFS[0]!]);
    });

    const rightDoc = new Y.Doc();
    Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(left.ydoc));
    const rightNodes = rightDoc.getMap<Y.Map<unknown>>('nodes');
    const rightGraph = new SceneGraph(rightDoc, rightNodes, ORIGIN);

    const leftDef: ComponentPropertyDef = { id: 'left', name: 'Left', type: 'boolean', defaultValue: true };
    const rightDef: ComponentPropertyDef = { id: 'right', name: 'Right', type: 'text', defaultValue: 'R' };
    left.graph.updateComponent('set', 'componentPropertyDefs', { definitions: [DEFS[0]!, leftDef] });
    rightGraph.updateComponent('set', 'componentPropertyDefs', { definitions: [DEFS[0]!, rightDef] });

    const leftUpdate = Y.encodeStateAsUpdate(left.ydoc);
    const rightUpdate = Y.encodeStateAsUpdate(rightDoc);
    Y.applyUpdate(left.ydoc, rightUpdate);
    Y.applyUpdate(rightDoc, leftUpdate);

    const expected = ['left', 'p1', 'right'];
    expect(left.graph.getNode('set')?.components.componentPropertyDefs?.definitions.map((d) => d.id).sort()).toEqual(expected);
    expect(rightGraph.getNode('set')?.components.componentPropertyDefs?.definitions.map((d) => d.id).sort()).toEqual(expected);
  });

  it('does not resurrect a legacy definition deleted concurrently with another definition edit', () => {
    const left = freshGraph();
    left.graph.addNode(makeFrame('set', { componentSet: { defaultVariantId: '' } }));
    left.ydoc.transact(() => {
      left.yNodes.get('set')!.set(COMPONENT_PROPERTY_DEFS, [DEFS[0]!, DEFS[1]!]);
    });

    const rightDoc = new Y.Doc();
    Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(left.ydoc));
    const rightNodes = rightDoc.getMap<Y.Map<unknown>>('nodes');
    const rightGraph = new SceneGraph(rightDoc, rightNodes, ORIGIN);
    const editedD2 = { ...DEFS[1]!, name: 'Edited on right' };

    left.graph.updateComponent('set', 'componentPropertyDefs', { definitions: [DEFS[1]!] });
    rightGraph.updateComponent('set', 'componentPropertyDefs', { definitions: [DEFS[0]!, editedD2] });

    const leftUpdate = Y.encodeStateAsUpdate(left.ydoc);
    const rightUpdate = Y.encodeStateAsUpdate(rightDoc);
    Y.applyUpdate(left.ydoc, rightUpdate);
    Y.applyUpdate(rightDoc, leftUpdate);

    expect(left.graph.getNode('set')?.components.componentPropertyDefs?.definitions).toEqual([editedD2]);
    expect(rightGraph.getNode('set')?.components.componentPropertyDefs?.definitions).toEqual([editedD2]);
  });

  it('cloneNode makes an independent deep copy', () => {
    const node = makeFrame('set', { componentPropertyDefs: { definitions: DEFS } });
    const clone = cloneNode(node);
    expect(clone.components.componentPropertyDefs).toEqual(node.components.componentPropertyDefs);
    expect(clone.components.componentPropertyDefs).not.toBe(node.components.componentPropertyDefs);
    // Mutating the clone's nested arrays must not touch the source.
    clone.components.componentPropertyDefs!.definitions[0]!.variantOptions!.push('Huge');
    expect(node.components.componentPropertyDefs!.definitions[0]!.variantOptions).toEqual(['Small', 'Large']);
  });
});

// ── componentPropertyRefs — 3 prefixed scalars on a child (precedent: arrowheads) ──

describe('componentPropertyRefs (scalars on a child node)', () => {
  it('round-trips; component present iff any scalar is set', () => {
    const { graph } = freshGraph();
    graph.addNode(makeFrame('child', { componentPropertyRefs: { visible: 'p2' } }));
    expect(graph.getNode('child')?.components.componentPropertyRefs).toEqual({ visible: 'p2' });
  });

  it('carries all three fields', () => {
    const { graph, ydoc, yNodes } = freshGraph();
    const refs: ComponentPropertyRefsComponent = { visible: 'p2', characters: 'p3', mainComponent: 'p4' };
    graph.addNode(makeFrame('child', { componentPropertyRefs: refs }));
    expect(reopen(ydoc, yNodes).getNode('child')?.components.componentPropertyRefs).toEqual(refs);
  });

  it('updateComponent sets individual scalars, merging with existing', () => {
    const { graph } = freshGraph();
    graph.addNode(makeFrame('child', { componentPropertyRefs: { visible: 'p2' } }));
    graph.updateComponent('child', 'componentPropertyRefs', { characters: 'p3' });
    expect(graph.getNode('child')?.components.componentPropertyRefs).toEqual({ visible: 'p2', characters: 'p3' });
  });

  it('removeComponent deletes all three scalars', () => {
    const { graph, yNodes } = freshGraph();
    graph.addNode(makeFrame('child', { componentPropertyRefs: { visible: 'p2', characters: 'p3', mainComponent: 'p4' } }));
    graph.removeComponent('child', 'componentPropertyRefs');
    expect(graph.getNode('child')?.components.componentPropertyRefs).toBeUndefined();
    const yNode = yNodes.get('child')!;
    expect(yNode.has(COMPONENT_PROPERTY_REF_VISIBLE)).toBe(false);
    expect(yNode.has(COMPONENT_PROPERTY_REF_CHARACTERS)).toBe(false);
    expect(yNode.has(COMPONENT_PROPERTY_REF_MAIN_COMPONENT)).toBe(false);
  });

  it('cloneNode makes an independent copy', () => {
    const node = makeFrame('child', { componentPropertyRefs: { visible: 'p2' } });
    const clone = cloneNode(node);
    expect(clone.components.componentPropertyRefs).toEqual(node.components.componentPropertyRefs);
    expect(clone.components.componentPropertyRefs).not.toBe(node.components.componentPropertyRefs);
  });
});

// ── componentProperties — nested Y.Map on the instance (precedent: modeOverrides) ──

describe('componentProperties (nested Y.Map on the instance)', () => {
  it('round-trips addNode → Y.Map → shadow', () => {
    const { graph } = freshGraph();
    graph.addNode(makeFrame('inst', { componentProperties: { values: { p1: 'Large', p2: false } } }));
    expect(graph.getNode('inst')?.components.componentProperties?.values).toEqual({ p1: 'Large', p2: false });
  });

  it('stores as a real Y.Map (nested type, not a blob)', () => {
    const { graph, yNodes } = freshGraph();
    graph.addNode(makeFrame('inst', { componentProperties: { values: { p1: 'Large' } } }));
    expect(yNodes.get('inst')?.get(COMPONENT_PROPERTIES)).toBeInstanceOf(Y.Map);
  });

  it('MERGE: two updateComponent partials on different defIds both survive', () => {
    const { graph } = freshGraph();
    graph.addNode(makeFrame('inst', { componentProperties: { values: {} } }));
    graph.updateComponent('inst', 'componentProperties', { values: { p1: 'Large' } });
    graph.updateComponent('inst', 'componentProperties', { values: { p2: true } });
    // p1 is NOT clobbered by the p2 write — the reason this carrier is a Y.Map
    // (per-property merge), not a whole-value blob.
    expect(graph.getNode('inst')?.components.componentProperties?.values).toEqual({ p1: 'Large', p2: true });
  });

  it('updateComponent overwrites an existing defId in place', () => {
    const { graph } = freshGraph();
    graph.addNode(makeFrame('inst', { componentProperties: { values: { p1: 'Small' } } }));
    graph.updateComponent('inst', 'componentProperties', { values: { p1: 'Large' } });
    expect(graph.getNode('inst')?.components.componentProperties?.values).toEqual({ p1: 'Large' });
  });

  it('deletes one value in the existing nested map and preserves an offline concurrent sibling edit', () => {
    const left = freshGraph();
    left.graph.addNode(makeFrame('inst', {
      componentProperties: { values: { p1: 'Small', p2: 'Before' } },
    }));
    const originalMap = left.yNodes.get('inst')!.get(COMPONENT_PROPERTIES);

    const rightDoc = new Y.Doc();
    Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(left.ydoc));
    const rightNodes = rightDoc.getMap<Y.Map<unknown>>('nodes');
    const rightGraph = new SceneGraph(rightDoc, rightNodes, ORIGIN);

    left.graph.removeComponentPropertyValue('inst', 'p1');
    rightGraph.updateComponent('inst', 'componentProperties', { values: { p2: 'After' } });

    const leftUpdate = Y.encodeStateAsUpdate(left.ydoc);
    const rightUpdate = Y.encodeStateAsUpdate(rightDoc);
    Y.applyUpdate(left.ydoc, rightUpdate);
    Y.applyUpdate(rightDoc, leftUpdate);

    expect(left.yNodes.get('inst')!.get(COMPONENT_PROPERTIES)).toBe(originalMap);
    expect(left.graph.getNode('inst')?.components.componentProperties?.values).toEqual({ p2: 'After' });
    expect(rightGraph.getNode('inst')?.components.componentProperties?.values).toEqual({ p2: 'After' });
  });

  it('removeComponent drops the nested map', () => {
    const { graph, yNodes } = freshGraph();
    graph.addNode(makeFrame('inst', { componentProperties: { values: { p1: 'Large' } } }));
    graph.removeComponent('inst', 'componentProperties');
    expect(graph.getNode('inst')?.components.componentProperties).toBeUndefined();
    expect(yNodes.get('inst')?.has(COMPONENT_PROPERTIES)).toBe(false);
  });

  it('persists across a shadow rebuild (CRDT persistence)', () => {
    const { graph, ydoc, yNodes } = freshGraph();
    const values: ComponentPropertiesComponent['values'] = { p1: 'Large', p2: false, p3: 'Hi' };
    graph.addNode(makeFrame('inst', { componentProperties: { values } }));
    expect(reopen(ydoc, yNodes).getNode('inst')?.components.componentProperties?.values).toEqual(values);
  });

  it('cloneNode makes an independent copy of the values record', () => {
    const node = makeFrame('inst', { componentProperties: { values: { p1: 'Large' } } });
    const clone = cloneNode(node);
    expect(clone.components.componentProperties).toEqual(node.components.componentProperties);
    expect(clone.components.componentProperties!.values).not.toBe(node.components.componentProperties!.values);
    clone.components.componentProperties!.values.p2 = true;
    expect(node.components.componentProperties!.values).toEqual({ p1: 'Large' });
  });
});

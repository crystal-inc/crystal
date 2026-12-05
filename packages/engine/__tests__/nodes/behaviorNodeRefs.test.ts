import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createBehaviorEntry,
  validateBehaviorEntry,
} from '../../src/nodes/behavior';
import { cloneNode } from '../../src/nodes/clone';
import { createNode } from '../../src/nodes/factory';
import { prepareDuplicateForest } from '../../src/operations/duplicateNodes';
import {
  readBehaviorRows,
  writeBehaviorRows,
} from '../../src/scene/behaviorRows';
import { validateBehaviorPayload } from '../../src/serialization/nativeSceneComponentValidation';
import {
  encodeNativeSceneSnapshot,
  decodeNativeSceneSnapshot,
} from '../../src/serialization';
import { createStandaloneSceneGraph } from '../../src/testing';

const entry = { id: 'e', kind: 'load', title: '', enabled: true } as const;

describe('declared behavior node references', () => {
  it('validates and copies a bounded plain record, preserving absent and empty refs', () => {
    const nodeRefs = { owner: 'owner-id', control0: 'control-id' };
    const result = validateBehaviorEntry({ ...entry, nodeRefs });
    expect(result).toEqual({ ...entry, nodeRefs });
    expect(result?.nodeRefs).not.toBe(nodeRefs);
    expect(validateBehaviorEntry(entry)).not.toHaveProperty('nodeRefs');
    expect(validateBehaviorEntry({ ...entry, nodeRefs: {} })?.nodeRefs).toEqual(
      {},
    );
    expect(
      validateBehaviorEntry({
        ...entry,
        nodeRefs: Object.assign(Object.create(null), nodeRefs),
      })?.nodeRefs,
    ).toEqual(nodeRefs);
    const maximum = Object.fromEntries(
      Array.from({ length: 160 }, (_, i) => [`control${i}`, 'x'.repeat(256)]),
    );
    expect(
      validateBehaviorEntry({ ...entry, nodeRefs: maximum })?.nodeRefs,
    ).toEqual(maximum);
  });

  it('rejects partial, over-cap and non-plain reference records individually', () => {
    const corrupt = [
      ['null', null],
      ['array', []],
      ['string', 'id'],
      ['invalid key', { 'Bad Key': 'id' }],
      ['long key', { ['a'.repeat(33)]: 'id' }],
      ['empty id', { owner: '' }],
      ['numeric id', { owner: 1 }],
      ['long id', { owner: 'x'.repeat(257) }],
      [
        'over the record cap',
        Object.fromEntries(
          Array.from({ length: 161 }, (_, i) => [`control${i}`, 'id']),
        ),
      ],
      ['reserved key', JSON.parse('{"__proto__":"id"}')],
      ['non-plain prototype', Object.create({ owner: 'id' })],
      ['symbol key', { [Symbol('owner')]: 'id' }],
    ] as const;
    for (const [label, nodeRefs] of corrupt)
      expect
        .soft(validateBehaviorEntry({ ...entry, nodeRefs }), label)
        .toBeNull();
  });

  it('refuses hidden data and unreadable reference records', () => {
    const corrupt = [
      ['hidden data', Object.defineProperty({}, 'owner', { value: 'id' })],
      [
        'accessor',
        Object.defineProperty({}, 'owner', {
          enumerable: true,
          get() {
            throw new Error('untrusted');
          },
        }),
      ],
      [
        'unreadable proxy',
        new Proxy(
          {},
          {
            ownKeys() {
              throw new Error('untrusted');
            },
          },
        ),
      ],
    ] as const;
    for (const [label, nodeRefs] of corrupt)
      expect
        .soft(validateBehaviorEntry({ ...entry, nodeRefs }), label)
        .toBeNull();
  });

  it('deep-copies declared refs in creation and both clone modes', () => {
    const nodeRefs = { owner: 'original' };
    const init = { kind: 'load' as const, nodeRefs };
    const created = createBehaviorEntry(init);
    expect(created.nodeRefs).toEqual(nodeRefs);
    expect(created.nodeRefs).not.toBe(nodeRefs);
    const source = createNode('rect', { behavior: { entries: [created] } });
    for (const mode of ['independent', 'variant'] as const) {
      const copy = cloneNode(source, mode).components.behavior!.entries[0]!;
      expect(copy.nodeRefs).toEqual(nodeRefs);
      expect(copy.nodeRefs).not.toBe(created.nodeRefs);
    }
  });

  it('round-trips through CRDT rows and the native snapshot validator', () => {
    const value = { ...entry, nodeRefs: { owner: 'owner-id' } };
    const doc = new Y.Doc();
    const node = doc.getMap('nodes').set('n', new Y.Map<unknown>());
    writeBehaviorRows(node, [value]);
    const peer = new Y.Doc();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
    expect(
      readBehaviorRows(peer.getMap<Y.Map<unknown>>('nodes').get('n')!),
    ).toEqual([value]);
    expect(() =>
      validateBehaviorPayload({ entries: [value] }, 'n.behavior'),
    ).not.toThrow();
    const graph = createStandaloneSceneGraph();
    const source = createNode('rect', { behavior: { entries: [value] } });
    graph.addNode(source);
    const snapshot = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, [source.id])),
    );
    expect(
      decodeNativeSceneSnapshot(snapshot).getNode(source.id)?.components
        .behavior?.entries,
    ).toEqual([value]);
    expect(() =>
      validateBehaviorPayload(
        { entries: [{ ...entry, nodeRefs: { owner: 1 } }] },
        'n.behavior',
      ),
    ).toThrow();
    doc.destroy();
    peer.destroy();
  });

  it('remaps only declared targets inside a duplicate forest, retaining opaque code and outside references', () => {
    const graph = createStandaloneSceneGraph();
    const control = createNode('rect');
    const external = createNode('rect');
    graph.addNode(control);
    graph.addNode(external);
    const js = `crystal.el('${control.id}');`;
    const declared = {
      ...entry,
      js,
      navigate: { frameId: control.id },
      params: [
        {
          key: 'value',
          label: 'Value',
          type: 'select' as const,
          value: control.id,
          options: [control.id],
        },
      ],
      nodeRefs: { control: control.id, outside: external.id },
    };
    const owner = createNode('frame', { behavior: { entries: [declared] } });
    graph.addNode(owner);
    const result = prepareDuplicateForest(graph, [owner.id, control.id]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.prepared.materialize(graph, new Map()).ok).toBe(true);
    const [ownerCopy, controlCopy] = result.prepared.roots;
    const copied = graph.getNode(ownerCopy!.resultId)!.components.behavior!
      .entries[0]!;
    expect(copied.nodeRefs).toEqual({
      control: controlCopy!.resultId,
      outside: external.id,
    });
    expect(copied.js).toBe(js);
    expect(copied.navigate).toEqual(declared.navigate);
    expect(copied.params).toEqual(declared.params);
    expect(
      graph.getNode(owner.id)!.components.behavior!.entries[0]!.nodeRefs,
    ).toEqual(declared.nodeRefs);
  });
});

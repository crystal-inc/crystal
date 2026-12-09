import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { setPlainTextOnYFragment } from '@repo/engine/nodes';
import { drainNodeChanges } from '../../_nodeChanges';
import {
  DeltaSerializerV2,
  type CommittedPositionChanges,
} from '../../../src/render-core/delta/DeltaSerializerV2';
import {
  OPS,
  HEADER_SIZE,
  RECORD_TAG_V2_SIZE,
} from '../../../src/render-core/generated/deltaLayoutV2';

const disposables: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dispose of disposables.splice(0)) dispose();
});

function recordOps(buffer: ArrayBuffer): number[] {
  const view = new DataView(buffer);
  const ops: number[] = [];
  for (let cursor = HEADER_SIZE; cursor < buffer.byteLength; ) {
    ops.push(view.getUint8(cursor));
    cursor += RECORD_TAG_V2_SIZE + view.getUint32(cursor + 4, true);
  }
  return ops;
}

function fixture(size = 1) {
  const graph = createStandaloneSceneGraph();
  const local = new LocalScene(graph);
  const nodes = Array.from({ length: size }, () => createTestNode('text'));
  graph.batchUpdate(() => {
    for (const node of nodes) graph.addNode(node);
  });
  const serializer = new DeltaSerializerV2(graph, local);
  const fragments = nodes.map(
    (node) => graph.getNode(node.id)!.components.text!.doc,
  );
  for (const fragment of fragments)
    setPlainTextOnYFragment(
      fragment,
      'A " { } ,"text": & é 😀\n' + 'abcdef'.repeat(100),
    );
  serializer.serializeBulk();
  function changes(): CommittedPositionChanges {
    return { ...drainNodeChanges(graph), tokens: false };
  }
  changes();
  disposables.push(() => {
    serializer.dispose();
    graph.destroy();
  });
  function move(selected = nodes) {
    graph.batchUpdate(() => {
      for (const node of selected) {
        const transform = graph.getNode(node.id)!.components.transform;
        graph.updateComponent(node.id, 'transform', {
          x: transform.x + 0.173,
          y: transform.y - 0.211,
        });
      }
    });
  }
  return { graph, local, nodes, fragments, serializer, changes, move };
}

describe('POSITION text layout identity ownership', () => {
  it.each([1, 2])(
    'publishes exact revisions without reserializing unchanged XML at %s roots',
    (size) => {
      const f = fixture(size);
      const spies = f.fragments.map((fragment) => vi.spyOn(fragment, 'toJSON'));
      f.move();
      const dirty = f.changes();
      expect(
        recordOps(f.serializer.serializeIncremental(dirty.nodes, dirty)),
      ).toEqual(Array.from({ length: size }, () => OPS.POSITION));
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
      for (const node of f.nodes)
        expect(f.serializer.expectedTextLayoutRevision(node.id)).toBe(2);
      for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1);
    },
  );

  it('recomputes content after each independent full publication', () => {
    const controls = [
      'omitted',
      'width',
      'rotation',
      'stroke',
      'style',
      'xml',
      'cross-poll-xml',
      'metadata',
      'recreated',
    ] as const;
    const f = fixture(controls.length);
    for (const [index, control] of controls.entries()) {
      // Each refusal has an untouched text root and independent XML, after
      // the same real bulk established committed text identity for all roots.
      const node = f.nodes[index]!;
      const fragment = f.fragments[index]!;
      const spy = vi.spyOn(fragment, 'toJSON');
      f.move([node]);
      if (control === 'width')
        f.graph.updateComponent(node.id, 'transform', { width: 121.25 });
      if (control === 'rotation')
        f.graph.updateComponent(node.id, 'transform', { rotation: 12 });
      if (control === 'stroke')
        f.graph.insertCollectionItem(node.id, 'strokes', {
          paint: { type: 'solid', color: { r: 0.1, g: 0.2, b: 0.3, a: 1 } },
          weight: { kind: 'uniform', value: 3 },
          opacity: 1,
          visible: true,
          position: 'center',
        });
      if (control === 'style')
        f.graph.updateComponent(node.id, 'text', { verticalAlign: 'bottom' });
      if (control === 'xml' || control === 'cross-poll-xml') {
        // Drain XY precision before the later XML event; the later event
        // itself must prevent narrow admission for the same root.
        if (control === 'cross-poll-xml') f.changes();
        setPlainTextOnYFragment(fragment, 'new nested payload');
      }
      if (control === 'metadata')
        f.graph.updateNode(node.id, { name: 'renamed text' });
      if (control === 'recreated') {
        const current = f.graph.getNode(node.id)!;
        f.graph.removeNode(node.id);
        f.graph.addNode(current);
        f.move([node]);
      }
      // A recreated node owns a newly integrated fragment.
      const currentFragment = f.graph.getNode(node.id)!.components.text!.doc;
      const currentSpy =
        currentFragment === fragment
          ? spy
          : vi.spyOn(currentFragment, 'toJSON');
      currentSpy.mockClear();
      const dirty = f.changes();
      const operations = recordOps(
        f.serializer.serializeIncremental(
          dirty.nodes,
          control === 'omitted' ? undefined : dirty,
        ),
      );
      expect(operations, control).not.toContain(OPS.POSITION);
      expect(currentSpy, control).toHaveBeenCalled();
      expect(
        f.serializer.expectedTextLayoutRevision(node.id),
        control,
      ).not.toBeNull();
      currentSpy.mockRestore();
      if (currentSpy !== spy) spy.mockRestore();
    }
  });

  it('rejects nested edits after POSITION emission before dirty changes drain', () => {
    const f = fixture();
    const node = f.nodes[0]!;
    f.move();
    const dirty = f.changes();
    f.serializer.serializeIncremental(dirty.nodes, dirty);
    expect(f.serializer.expectedTextLayoutRevision(node.id)).toBe(2);
    setPlainTextOnYFragment(
      f.fragments[0]!,
      'changed AFTER serialize BEFORE render',
    );
    expect(f.serializer.expectedTextLayoutRevision(node.id)).toBeNull();
    const xmlDirty = f.changes();
    expect(
      recordOps(f.serializer.serializeIncremental(xmlDirty.nodes, xmlDirty)),
    ).not.toContain(OPS.POSITION);
    expect(f.serializer.expectedTextLayoutRevision(node.id)).toBe(3);
  });

  it('retains exact no-op and signed-zero acknowledgement revisions', () => {
    const f = fixture();
    const node = f.nodes[0]!;
    f.graph.updateComponent(node.id, 'transform', { x: -0, y: 0 });
    // Add a nonzero position so the real change witness exists regardless of
    // the initial signed-zero equality policy in the canonical model.
    f.graph.updateComponent(node.id, 'transform', { x: -0, y: 1 });
    const dirty = f.changes();
    const spy = vi.spyOn(f.fragments[0]!, 'toJSON');
    expect(
      recordOps(f.serializer.serializeIncremental(dirty.nodes, dirty)),
    ).toEqual([OPS.POSITION]);
    expect(spy).not.toHaveBeenCalled();
    expect(f.serializer.expectedTextLayoutRevision(node.id)).toBe(2);
    spy.mockClear();
    // Re-emission of identical canonical components remains a native receipt.
    expect(
      recordOps(f.serializer.serializeIncremental(dirty.nodes, dirty)),
    ).toEqual([OPS.POSITION]);
    expect(spy).not.toHaveBeenCalled();
    expect(f.serializer.expectedTextLayoutRevision(node.id)).toBe(3);
  });

  it('recomputes current and prior overlay text instead of reusing committed payload', () => {
    const f = fixture();
    const node = f.nodes[0]!;
    const spy = vi.spyOn(f.fragments[0]!, 'toJSON');
    const scope = f.local.forOwner('position-identity-overlay');
    scope.overrideNode(node.id, { transform: { width: 95 } });
    f.move();
    const dirty = f.changes();
    expect(
      recordOps(f.serializer.serializeIncremental(dirty.nodes, dirty)),
    ).not.toContain(OPS.POSITION);
    expect(spy).toHaveBeenCalled();
    expect(f.serializer.expectedTextLayoutRevision(node.id)).toBe(2);
    scope.clear();
    spy.mockClear();
    const clear = f.changes();
    const receipts = recordOps(
      f.serializer.serializeIncremental(clear.nodes, clear),
    );
    expect(receipts).not.toContain(OPS.POSITION);
    expect(spy).toHaveBeenCalled();
    // Existing overlay cleanup can emit both restoration and committed UPSERTs.
    // Every text UPSERT remains a receipt; preserve that exact revision count.
    expect(f.serializer.expectedTextLayoutRevision(node.id)).toBe(
      2 + receipts.filter((op) => op === OPS.UPSERT).length,
    );
  });

  it('restarts ownership on bulk reseed and rejects removed or disposed text', () => {
    const f = fixture();
    const node = f.nodes[0]!;
    f.move();
    const dirty = f.changes();
    f.serializer.serializeIncremental(dirty.nodes, dirty);
    expect(f.serializer.expectedTextLayoutRevision(node.id)).toBe(2);
    f.serializer.serializeBulk();
    expect(f.serializer.expectedTextLayoutRevision(node.id)).toBe(1);
    f.graph.removeNode(node.id);
    const removed = f.changes();
    f.serializer.serializeIncremental(removed.nodes, removed);
    expect(f.serializer.expectedTextLayoutRevision(node.id)).toBeNull();
    f.graph.addNode(node);
    const restored = f.changes();
    f.serializer.serializeIncremental(restored.nodes, restored);
    expect(f.serializer.expectedTextLayoutRevision(node.id)).toBe(1);
    f.serializer.dispose();
    expect(f.serializer.expectedTextLayoutRevision(node.id)).toBeNull();
  });
});

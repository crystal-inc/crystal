import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createNode } from '../../src/nodes/factory';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { rebuildShadow } from '../../src/scene/shadow';

/**
 * Deploy-order guard: a server (or newer peer) may write keys for a
 * component this client does not know yet. An older client must read that
 * component as ABSENT — never decode it, never throw — and still rebuild the
 * node. The prefix is synthetic on purpose: a real future component stops
 * being "unknown" the moment it ships, so it could not pin this durably.
 */
const ORIGIN = Symbol('unknown-component-keys-test');
const UNKNOWN_PRESENT = 'futureComponent:present';
const UNKNOWN_ROW = 'futureComponent:row:e1';

function peer() {
  const doc = new Y.Doc();
  const graph = new SceneGraph(
    doc,
    doc.getMap<Y.Map<unknown>>('nodes'),
    ORIGIN,
  );
  return { doc, graph };
}

function sync(from: Y.Doc, to: Y.Doc): void {
  Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)));
}

function writeUnknownKeys(doc: Y.Doc): void {
  const yNode = doc.getMap<Y.Map<unknown>>('nodes').get('n')!;
  doc.transact(() => {
    yNode.set(UNKNOWN_PRESENT, true);
    yNode.set(UNKNOWN_ROW, {
      kind: 'hover',
      title: 't',
      enabled: true,
      js: 'x',
    });
  });
}

describe('unknown component keys', () => {
  it('reads unknown component keys from a remote peer as absent, without throwing', () => {
    const a = peer();
    const b = peer();
    a.graph.addNode({ ...createNode('rect'), id: 'n' });
    sync(a.doc, b.doc);
    // Drain the ADD so the next batch on B is a pure key change on an
    // existing node; an add is a full update for its own reasons and would
    // make the `touched` assertion below pass vacuously.
    b.graph.getRecentNodeChanges();
    const metadataChanged: string[] = [];
    const componentChanged: string[] = [];
    b.graph.setHooks({
      onNodeMetadataChanged: (id) => metadataChanged.push(id),
      onComponentChanged: (id, key) => componentChanged.push(`${id}.${key}`),
    });

    writeUnknownKeys(a.doc);
    expect(() => sync(a.doc, b.doc)).not.toThrow();

    const node = b.graph.getNode('n')!;
    expect(Object.keys(node.components).sort()).toEqual(
      Object.keys(a.graph.getNode('n')!.components).sort(),
    );
    expect(node.components).not.toHaveProperty('futureComponent');

    // The node MUST be rebuilt as a FULL update. Three witnesses, because
    // each alone passes vacuously in some broken world:
    // - the row must exist (a missing row also reads `touched` undefined);
    // - `touched` must be undefined (a decoded component would read as
    //   `Set{'futureComponent'}`);
    // - the full-update hook must fire (the journal folds an empty-prefix,
    //   non-full row to `touched: undefined` too, so the journal alone cannot
    //   tell "unknown key ignored silently" from "full update").
    const changes = b.graph.getRecentNodeChanges();
    expect(changes.has('n')).toBe(true);
    expect(changes.get('n')!.touched).toBeUndefined();
    expect(metadataChanged).toEqual(['n']);
    expect(componentChanged).toEqual([]);

    // Control: a KNOWN component write on the same node is classified
    // precisely, so the journal does distinguish the two cases.
    a.graph.updateComponent('n', 'appearance', { opacity: 0.5 });
    sync(a.doc, b.doc);
    expect([
      ...(b.graph.getRecentNodeChanges().get('n')?.touched ?? []),
    ]).toEqual(['appearance']);
  });

  it('hydrates a document that already carries unknown component keys', () => {
    const a = peer();
    a.graph.addNode({ ...createNode('rect'), id: 'n' });
    writeUnknownKeys(a.doc);

    const hydrated = new SceneGraph(
      a.doc,
      a.doc.getMap<Y.Map<unknown>>('nodes'),
      ORIGIN,
    );
    expect(hydrated.getNode('n')).toBeDefined();
    expect(hydrated.getNode('n')!.components).not.toHaveProperty(
      'futureComponent',
    );
    expect(
      rebuildShadow(a.doc.getMap<Y.Map<unknown>>('nodes').get('n')!)!
        .components,
    ).not.toHaveProperty('futureComponent');
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { childrenOf, documentEquals } from '../../src/model/document';
import { CrystalProjection } from '../../src/scene/CrystalProjection';
import { fromWorkspace } from '../../src/scene/fromWorkspace';

let doc: WorkspaceDoc;
let projection: CrystalProjection;
afterEach(async () => { projection?.destroy(); await doc?.destroy(); });

function addRect(id: string, parentId: string | null, index?: number): void {
  const page = doc.getPages()[0]!;
  const node = createNode(parentId === null && id.startsWith('f') ? 'frame' : 'rect', { transform: { x: 1, y: 1, width: 5, height: 5 } });
  node.id = id; node.name = id;
  page.sceneGraph.addNode(node, parentId, index);
}

describe('CrystalProjection', () => {
  it('tracks node adds, updates, moves, reorders and removes', async () => {
    doc = await WorkspaceTesting.open({ workspaceId: 'proj-1' });
    projection = CrystalProjection.attach(doc);
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const changes: ReadonlySet<string>[] = [];
    projection.subscribe((_doc, ids) => changes.push(ids));

    const beforeAdd = changes.length;
    await doc.atomic('add', () => { addRect('f1', null); addRect('a', 'f1'); addRect('b', 'f1'); });
    expect(documentEquals(projection.current(), fromWorkspace(doc))).toBe(true);
    // `doc.atomic` does not open one Yjs transaction around its body — each
    // `SceneGraph.addNode` call below runs (and commits) its own `transact()`. Landing
    // the first node on a fresh page also fires `WorkspacePage`'s one-time "empty
    // canvas intro" metadata reconcile, which is itself a page-list-only batch with no
    // node changes. So this step raises several change batches rather than one
    // combined one; union everything it raised instead of asserting on the last batch.
    const addedIds = new Set(changes.slice(beforeAdd).flatMap((ids) => [...ids]));
    expect(addedIds).toEqual(new Set(['f1', 'a', 'b']));

    await doc.atomic('update', () => graph.updateComponent('a', 'transform', { x: 42 }));
    expect(projection.current().nodes.get('a')?.attrs.x).toBe(42);
    expect(changes.at(-1)).toEqual(new Set(['a']));

    await doc.atomic('reorder', () => graph.moveNode('b', 'f1', 0));
    expect(childrenOf(projection.current(), 'node:f1')).toEqual(['b', 'a']);

    await doc.atomic('move out', () => graph.moveNode('a', null, 0));
    expect(childrenOf(projection.current(), `page:${page.id}`)).toEqual(['a', 'f1']);
    expect(documentEquals(projection.current(), fromWorkspace(doc))).toBe(true);

    await doc.atomic('remove', () => graph.removeNode('f1'));
    expect(projection.current().nodes.has('b')).toBe(false);
    expect(documentEquals(projection.current(), fromWorkspace(doc))).toBe(true);
  });

  it('tracks pages and tokens, and current() is stable between changes', async () => {
    doc = await WorkspaceTesting.open({ workspaceId: 'proj-2' });
    projection = CrystalProjection.attach(doc);
    const before = projection.current();
    expect(projection.current()).toBe(before);
    const revision = projection.revision;

    await doc.atomic('page', () => { doc.addPage('Two', { id: 'two' }); });
    expect(projection.current().pages.map((p) => p.id)).toContain('two');
    expect(projection.revision).toBeGreaterThan(revision);

    await doc.atomic('tokens', () => { doc.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} }); });
    expect(projection.current().tokenSets.map((s) => s.id)).toEqual(['core']);
    expect(documentEquals(projection.current(), fromWorkspace(doc))).toBe(true);

    await doc.atomic('page rm', () => { doc.removePage('two'); });
    expect(projection.current().pages.map((p) => p.id)).not.toContain('two');
  });

  it('stops observing after destroy', async () => {
    doc = await WorkspaceTesting.open({ workspaceId: 'proj-3' });
    projection = CrystalProjection.attach(doc);
    const revision = projection.revision;
    projection.destroy();
    await doc.atomic('add', () => addRect('x', null));
    expect(projection.revision).toBe(revision);
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { childrenOf, documentEquals } from '../../src/model/document';
import { applyPatch } from '../../src/scene/applyPatch';
import { CrystalProjection } from '../../src/scene/CrystalProjection';
import { fromWorkspace } from '../../src/scene/fromWorkspace';

let doc: WorkspaceDoc;
let projection: CrystalProjection;
afterEach(async () => {
  projection?.destroy();
  await doc?.destroy();
});

function addRect(id: string, parentId: string | null, index?: number): void {
  const page = doc.getPages()[0]!;
  const node = createNode(
    parentId === null && id.startsWith('f') ? 'frame' : 'rect',
    { transform: { x: 1, y: 1, width: 5, height: 5 } },
  );
  node.id = id;
  node.name = id;
  page.sceneGraph.addNode(node, parentId, index);
}

describe('CrystalProjection', () => {
  it('names the workspace revision only of its current snapshot', async () => {
    doc = await WorkspaceTesting.open({ workspaceId: 'proj-revision' });
    projection = CrystalProjection.attach(doc);
    const first = projection.current();
    expect(CrystalProjection.revisionOf(first)).toBe(doc.getRevision());
    // An edited copy is not the replica's state.
    expect(CrystalProjection.revisionOf({ ...first })).toBeUndefined();
    addRect('r', null);
    expect(CrystalProjection.revisionOf(first)).toBeUndefined();
    const second = projection.current();
    expect(CrystalProjection.revisionOf(second)).toBe(doc.getRevision());
    projection.destroy();
    expect(CrystalProjection.revisionOf(second)).toBeUndefined();
  });

  it.each(['yjs', 'compact'] as const)(
    'withholds revision proof while %s observers are pending',
    async (backend) => {
      doc = await WorkspaceTesting.open({
        workspaceId: 'proj-publishing',
        backend,
      });
      projection = CrystalProjection.attach(doc);
      const graph = doc.getPages()[0]!.sceneGraph;
      const observed: (string | undefined)[] = [];
      projection.subscribe((snapshot) =>
        observed.push(CrystalProjection.revisionOf(snapshot)),
      );
      graph.batchUpdate(() => {
        addRect('f1', null);
        expect(
          CrystalProjection.revisionOf(projection.current()),
        ).toBeUndefined();
      });
      expect(observed).toContain(undefined);
      expect(CrystalProjection.revisionOf(projection.current())).toBe(
        doc.getRevision(),
      );
    },
  );

  it.each([
    { attachBefore: false, removeNewer: false },
    { attachBefore: false, removeNewer: true },
    { attachBefore: true, removeNewer: false },
    { attachBefore: true, removeNewer: true },
  ])(
    'only proves canonical snapshots after a legacy collision (attachBefore=$attachBefore, removeNewer=$removeNewer)',
    async ({ attachBefore, removeNewer }) => {
      doc = await WorkspaceTesting.open({
        workspaceId: 'legacy-duplicates',
        backend: 'yjs',
      });
      const first = doc.getPages()[0]!;
      const second = doc.getPage(doc.addPage('Second'))!;
      addRect('frame', null);
      addRect('dup', 'frame');
      const duplicate = createNode('rect');
      duplicate.id = 'dup';
      if (attachBefore) projection = CrystalProjection.attach(doc);
      second.sceneGraph.addNode(duplicate);
      if (!attachBefore) projection = CrystalProjection.attach(doc);
      expect(projection.current().nodes.get('dup')?.pageId).toBe(second.id);
      expect(
        CrystalProjection.revisionOf(projection.current()),
      ).toBeUndefined();
      doc.reorderPages([second.id, first.id]);
      expect(
        CrystalProjection.revisionOf(projection.current()),
      ).toBeUndefined();
      (removeNewer ? second : first).sceneGraph.removeNode('dup');
      const snapshot = projection.current();
      // Preserve the helper's legacy projection (including its absent record).
      expect(snapshot.nodes.get('dup')?.pageId).toBe(
        removeNewer ? undefined : second.id,
      );
      // An observed add-then-remove refreshes the source parent during cleanup.
      // Attaching between those operations leaves that parent's historical child list.
      const converged = attachBefore && !removeNewer;
      expect(documentEquals(snapshot, fromWorkspace(doc))).toBe(converged);
      expect(CrystalProjection.revisionOf(snapshot)).toBe(
        converged ? doc.getRevision() : undefined,
      );
    },
  );

  it('tracks node adds, updates, moves, reorders and removes', async () => {
    doc = await WorkspaceTesting.open({ workspaceId: 'proj-1' });
    projection = CrystalProjection.attach(doc);
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const changes: ReadonlySet<string>[] = [];
    projection.subscribe((_doc, ids) => changes.push(ids));

    const beforeAdd = changes.length;
    await doc.atomic('add', () => {
      addRect('f1', null);
      addRect('a', 'f1');
      addRect('b', 'f1');
    });
    expect(documentEquals(projection.current(), fromWorkspace(doc))).toBe(true);
    // `doc.atomic` does not open one Yjs transaction around its body: each
    // `SceneGraph.addNode` call below runs (and commits) its own `transact()`. Landing
    // the first node on a fresh page also fires `WorkspacePage`'s one-time "empty
    // canvas intro" metadata reconcile, which is itself a page-list-only batch with no
    // node changes. So this step raises several change batches rather than one
    // combined one; union everything it raised instead of asserting on the last batch.
    const addedIds = new Set(
      changes.slice(beforeAdd).flatMap((ids) => [...ids]),
    );
    expect(addedIds).toEqual(new Set(['f1', 'a', 'b']));

    await doc.atomic('update', () =>
      graph.updateComponent('a', 'transform', { x: 42 }),
    );
    expect(projection.current().nodes.get('a')?.attrs.x).toBe(42);
    expect(changes.at(-1)).toEqual(new Set(['a']));

    await doc.atomic('reorder', () => graph.moveNode('b', 'f1', 0));
    expect(childrenOf(projection.current(), 'node:f1')).toEqual(['b', 'a']);

    await doc.atomic('move out', () => graph.moveNode('a', null, 0));
    expect(childrenOf(projection.current(), `page:${page.id}`)).toEqual([
      'a',
      'f1',
    ]);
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

    await doc.atomic('page', () => {
      doc.addPage('Two', { id: 'two' });
    });
    expect(projection.current().pages.map((p) => p.id)).toContain('two');
    expect(projection.revision).toBeGreaterThan(revision);

    await doc.atomic('tokens', () => {
      doc.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
    });
    expect(projection.current().tokenSets.map((s) => s.id)).toEqual(['core']);
    expect(documentEquals(projection.current(), fromWorkspace(doc))).toBe(true);

    await doc.atomic('page rm', () => {
      doc.removePage('two');
    });
    expect(projection.current().pages.map((p) => p.id)).not.toContain('two');
  });

  it('shares unchanged structure between snapshots and never changes a published one', async () => {
    doc = await WorkspaceTesting.open({ workspaceId: 'proj-share' });
    await doc.atomic('add', () => {
      addRect('f1', null);
      addRect('a', 'f1');
      addRect('f2', null);
      addRect('b', 'f2');
    });
    projection = CrystalProjection.attach(doc);
    const graph = doc.getPages()[0]!.sceneGraph;
    const before = projection.current();
    await doc.atomic('update', () =>
      graph.updateComponent('a', 'transform', { x: 42 }),
    );
    const after = projection.current();
    expect(after.nodes.get('a')?.attrs.x).toBe(42);
    expect(before.nodes.get('a')?.attrs.x).toBe(1);
    // Only the edited node's record and its own sibling list are new.
    expect(after.nodes.get('b')).toBe(before.nodes.get('b'));
    expect(after.childOrder.get('node:f2')).toBe(
      before.childOrder.get('node:f2'),
    );
    await doc.atomic('remove', () => graph.removeNode('f2'));
    expect(before.nodes.has('b')).toBe(true);
    expect(projection.current().nodes.has('b')).toBe(false);
    expect(documentEquals(projection.current(), fromWorkspace(doc))).toBe(true);
  });

  it('stops observing after destroy', async () => {
    doc = await WorkspaceTesting.open({ workspaceId: 'proj-3' });
    projection = CrystalProjection.attach(doc);
    const revision = projection.revision;
    projection.destroy();
    await doc.atomic('add', () => addRect('x', null));
    expect(projection.revision).toBe(revision);
  });

  // `applyPatch`'s cross-page `move` clones the whole subtree onto the target page's
  // graph PARENTS-FIRST, then removes it from the source graph only once every add has
  // landed, so the move reaches the projection as separate observer batches on TWO
  // different `SceneGraph`s, with the moved id's record already pointing at the new page
  // by the time the source graph's removal batch fires.
  describe('cross-page moves (applyPatch add-then-remove order)', () => {
    it('keeps a page-root frame with a child consistent across the move', async () => {
      doc = await WorkspaceTesting.open({ workspaceId: 'proj-move-1' });
      const home = doc.getPages()[0]!;
      doc.addPage('Two', { id: 'two' });
      const graph = home.sceneGraph;
      const f = createNode('frame', {
        transform: { x: 0, y: 0, width: 10, height: 10 },
      });
      f.id = 'f';
      f.name = 'f';
      graph.addNode(f, null);
      const c = createNode('rect', {
        transform: { x: 1, y: 1, width: 5, height: 5 },
      });
      c.id = 'c';
      c.name = 'c';
      graph.addNode(c, 'f');

      projection = CrystalProjection.attach(doc);
      expect(documentEquals(projection.current(), fromWorkspace(doc))).toBe(
        true,
      );

      const result = await applyPatch(
        doc,
        [{ op: 'move', id: 'f', pageId: 'two', parentId: null, index: 0 }],
        { label: 'move' },
      );
      expect(result.rejected).toEqual([]);
      expect(CrystalProjection.revisionOf(projection.current())).toBe(
        doc.getRevision(),
      );

      expect(documentEquals(projection.current(), fromWorkspace(doc))).toBe(
        true,
      );
      expect(childrenOf(projection.current(), `page:${home.id}`)).toEqual([]);
      expect(childrenOf(projection.current(), 'page:two')).toEqual(['f']);
      expect(childrenOf(projection.current(), 'node:f')).toEqual(['c']);
      expect(projection.current().nodes.get('f')?.pageId).toBe('two');
      expect(projection.current().nodes.get('c')?.pageId).toBe('two');
    });

    it("keeps the old parent's remaining child correct when the moved node was nested", async () => {
      doc = await WorkspaceTesting.open({ workspaceId: 'proj-move-2' });
      const home = doc.getPages()[0]!;
      doc.addPage('Two', { id: 'two' });
      const graph = home.sceneGraph;
      const g = createNode('frame', {
        transform: { x: 0, y: 0, width: 40, height: 40 },
      });
      g.id = 'g';
      g.name = 'g';
      graph.addNode(g, null);
      const f = createNode('frame', {
        transform: { x: 0, y: 0, width: 10, height: 10 },
      });
      f.id = 'f';
      f.name = 'f';
      graph.addNode(f, 'g');
      const c = createNode('rect', {
        transform: { x: 1, y: 1, width: 5, height: 5 },
      });
      c.id = 'c';
      c.name = 'c';
      graph.addNode(c, 'f');
      const h = createNode('rect', {
        transform: { x: 20, y: 20, width: 5, height: 5 },
      });
      h.id = 'h';
      h.name = 'h';
      graph.addNode(h, 'g');

      projection = CrystalProjection.attach(doc);
      expect(documentEquals(projection.current(), fromWorkspace(doc))).toBe(
        true,
      );

      const result = await applyPatch(
        doc,
        [{ op: 'move', id: 'f', pageId: 'two', parentId: null, index: 0 }],
        { label: 'move' },
      );
      expect(result.rejected).toEqual([]);
      expect(CrystalProjection.revisionOf(projection.current())).toBe(
        doc.getRevision(),
      );

      expect(documentEquals(projection.current(), fromWorkspace(doc))).toBe(
        true,
      );
      // `g` kept its second child on the source page.
      expect(childrenOf(projection.current(), 'node:g')).toEqual(['h']);
      expect(childrenOf(projection.current(), 'page:two')).toEqual(['f']);
      expect(childrenOf(projection.current(), 'node:f')).toEqual(['c']);
    });

    it('converges for the reverse order too: remove from the source graph first, then add to the target', async () => {
      doc = await WorkspaceTesting.open({ workspaceId: 'proj-move-3' });
      const home = doc.getPages()[0]!;
      doc.addPage('Two', { id: 'two' });
      const two = doc.getPage('two')!;
      const sourceGraph = home.sceneGraph;
      const targetGraph = two.sceneGraph;
      const g = createNode('frame', {
        transform: { x: 0, y: 0, width: 40, height: 40 },
      });
      g.id = 'g';
      g.name = 'g';
      sourceGraph.addNode(g, null);
      const f = createNode('frame', {
        transform: { x: 0, y: 0, width: 10, height: 10 },
      });
      f.id = 'f';
      f.name = 'f';
      sourceGraph.addNode(f, 'g');
      const c = createNode('rect', {
        transform: { x: 1, y: 1, width: 5, height: 5 },
      });
      c.id = 'c';
      c.name = 'c';
      sourceGraph.addNode(c, 'f');
      const h = createNode('rect', {
        transform: { x: 20, y: 20, width: 5, height: 5 },
      });
      h.id = 'h';
      h.name = 'h';
      sourceGraph.addNode(h, 'g');

      projection = CrystalProjection.attach(doc);
      expect(documentEquals(projection.current(), fromWorkspace(doc))).toBe(
        true,
      );

      // Manual cross-page move in the OPPOSITE order from `applyPatch.move`: remove from
      // the source graph first, then re-add the (cloned) subtree to the target graph.
      await doc.atomic('manual move', () => {
        const fNode = sourceGraph.getNode('f')!;
        const cNode = sourceGraph.getNode('c')!;
        sourceGraph.removeNode('f');
        targetGraph.addNode({ ...fNode, parentId: null }, null, 0);
        targetGraph.addNode({ ...cNode, parentId: 'f' }, 'f');
      });

      expect(documentEquals(projection.current(), fromWorkspace(doc))).toBe(
        true,
      );
      expect(childrenOf(projection.current(), 'node:g')).toEqual(['h']);
      expect(childrenOf(projection.current(), 'page:two')).toEqual(['f']);
      expect(childrenOf(projection.current(), 'node:f')).toEqual(['c']);
    });
  });
});

describe('a subtree that escapes a removed parent in the same batch', () => {
  // `fP` holds `fX` and `z`; `fX` holds `y`. One batch moves `fX` to the page root and
  // removes `fP`: `fX` and its own child stay in the projection, exactly as in the doc.
  async function seedEscape(backend: 'yjs' | 'compact'): Promise<void> {
    doc = await WorkspaceTesting.open({
      workspaceId: `proj-escape-${backend}`,
      backend,
    });
    addRect('fP', null);
    addRect('fX', 'fP');
    addRect('y', 'fX');
    addRect('z', 'fP');
    projection = CrystalProjection.attach(doc);
  }

  function expectEscaped(): void {
    const current = projection.current();
    expect(documentEquals(current, fromWorkspace(doc))).toBe(true);
    expect(childrenOf(current, 'node:fX')).toEqual(['y']);
    expect(current.nodes.has('fP')).toBe(false);
    expect(current.nodes.has('z')).toBe(false);
  }

  it.each([
    { backend: 'yjs', removalFirst: false },
    { backend: 'yjs', removalFirst: true },
    { backend: 'compact', removalFirst: false },
    { backend: 'compact', removalFirst: true },
  ] as const)(
    'keeps the escaped subtree in one batch ($backend, removal seen first: $removalFirst)',
    async ({ backend, removalFirst }) => {
      await seedEscape(backend);
      const graph = doc.getPages()[0]!.sceneGraph;
      graph.batchUpdate(() => {
        // Touching `fP` first makes the batch's dirty set meet its removal before the move.
        if (removalFirst) graph.updateComponent('fP', 'transform', { x: 7 });
        graph.moveNode('fX', null, 0);
        graph.removeNode('fP');
      });
      expectEscaped();
    },
  );

  it.each(['yjs', 'compact'] as const)(
    'keeps the escaped subtree through an applyPatch move + remove (%s)',
    async (backend) => {
      await seedEscape(backend);
      const pageId = doc.getPages()[0]!.id;
      const result = await applyPatch(
        doc,
        [
          { op: 'move', id: 'fX', pageId, parentId: null, index: 0 },
          { op: 'remove', id: 'fP' },
        ],
        { label: 'escape' },
      );
      expect(result.rejected).toEqual([]);
      expectEscaped();
    },
  );
});

it('proves only a direct immutable predecessor on the same live projection', async () => {
  doc = await WorkspaceTesting.open({
    workspaceId: 'proj-step',
    backend: 'yjs',
  });
  projection = CrystalProjection.attach(doc);
  const a = projection.current();
  let previous = a;
  const seen: string[] = [];
  projection.subscribe((snapshot, ids) => {
    // One edit can trigger multiple observer publications.
    expect(CrystalProjection.changedSince(previous, snapshot)).toEqual([
      ...ids,
    ]);
    expect(
      CrystalProjection.changedSince({ ...previous }, snapshot),
    ).toBeUndefined();
    seen.push(...ids);
    previous = snapshot;
  });
  addRect('first', null);
  const b = projection.current();
  addRect('second', null);
  const c = projection.current();
  expect(seen).toContain('first');
  expect(seen).toContain('second');
  expect(CrystalProjection.changedSince(a, c)).toBeUndefined();
  projection.destroy();
  expect(CrystalProjection.changedSince(b, c)).toBeUndefined();
});

it('never joins two observer edges across a cross-page subtree move', async () => {
  doc = await WorkspaceTesting.open({ workspaceId: 'proj-edge-move' });
  doc.addPage('Two', { id: 'two' });
  addRect('frame', null);
  addRect('child', 'frame');
  projection = CrystalProjection.attach(doc);
  const first = projection.current();
  let previous = first;
  let published = 0;
  projection.subscribe((after, ids) => {
    const direct = CrystalProjection.changedSince(previous, after);
    if (direct) expect(direct).toEqual([...ids]);
    previous = after;
    published++;
  });
  const result = await applyPatch(
    doc,
    [{ op: 'move', id: 'frame', pageId: 'two', parentId: null, index: 0 }],
    { label: 'move' },
  );
  expect(result.rejected).toEqual([]);
  expect(published).toBeGreaterThan(1);
  expect(
    CrystalProjection.changedSince(first, projection.current()),
  ).toBeUndefined();
  expect(documentEquals(projection.current(), fromWorkspace(doc))).toBe(true);
});

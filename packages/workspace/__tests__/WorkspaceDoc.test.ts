import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import {
  buildTextDocFragment,
  createNode,
  setPlainTextOnYFragment,
  textFragmentToPmJson,
  type BaseNode,
} from '@repo/engine/nodes';
import { parseTokenId } from '@repo/engine/tokens';
import { WorkspaceDoc } from '../src/design-document/WorkspaceDoc';
import { WorkspacePersistenceError } from '../src/persistence/types';
import { WorkspaceSchemaVersionError } from '../src/design-document/workspaceSchema';
import { WorkspaceTesting } from '../src/testing';
import { EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN } from '../src/design-document/WorkspacePage';

function makeRect(
  id: string,
  parentId: string | null = null,
  name = 'Rect',
): BaseNode {
  return {
    id,
    type: 'rect',
    name,
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    },
  };
}

function makeFrame(id: string, parentId: string | null = null): BaseNode {
  return {
    id,
    type: 'frame',
    name: 'Frame',
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      children: { clipContent: false },
    },
  };
}

const unusedPersistenceLifecycle = {
  durability: 'browser' as const,
  async flush() {},
  beginAtomic() {},
  async finishAtomic() {
    return null;
  },
  getSnapshot() {
    return { phase: 'ready' as const, pendingBytes: 0, error: null };
  },
  subscribe() {
    return () => {};
  },
};

describe('WorkspaceDoc', () => {
  it('writes exactly schema version 6 for a fresh workspace', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'fresh-schema-version',
    });

    expect(doc.ydoc.getMap<unknown>('meta').get('storeVersion')).toBe(6);
    await doc.destroy();
  });

  it('persists only the canonical Token, Theme, and Theme Group vocabulary', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'canonical-token-roots',
    });
    try {
      doc.tokenStore.addSet({ id: 'brand', name: 'Brand', tokens: {} });
      const tokenId = parseTokenId('brand-color');
      doc.tokenStore.setToken('brand', tokenId, {
        id: tokenId,
        setId: 'brand',
        path: 'color.brand',
        name: 'color.brand',
        type: 'color',
        value: { type: 'color', source: '#336699ff' },
      });
      doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      doc.tokenThemeStore.createTokenTheme({
        id: 'dark',
        name: 'Dark',
        groupId: 'scheme',
        sets: [{ setId: 'brand', status: 'reference-only' }],
      });
      doc.tokenThemeStore.selectTokenTheme('scheme', 'dark');

      expect([...doc.ydoc.share.keys()]).toEqual(
        expect.arrayContaining([
          'tokenSets',
          'tokens',
          'themes',
          'themeGroups',
          'activeThemes',
          'tokenSetStatuses',
        ]),
      );
      for (const legacyRoot of [
        'sets',
        'modes',
        'collections',
        'activeModes',
        'setStatuses',
      ]) {
        expect(doc.ydoc.share.has(legacyRoot)).toBe(false);
      }

      const tokenSet = doc.ydoc
        .getMap<Y.Map<unknown>>('tokenSets')
        .get('brand')!;
      // Tokens are flat records keyed by id; membership is their `setId`.
      const token = doc.ydoc.getMap<Y.Map<unknown>>('tokens').get(tokenId)!;
      expect(token.get('setId')).toBe('brand');
      expect((tokenSet.get('tokens') as Y.Map<unknown>).size).toBe(0);
      expect(tokenSet.has('variables')).toBe(false);
      expect(token.has('scopes')).toBe(false);

      const tokenTheme = doc.ydoc.getMap<Y.Map<unknown>>('themes').get('dark')!;
      expect(tokenTheme.get('themeGroupId')).toBe('scheme');
      expect(tokenTheme.get('tokenSetStatuses')).toEqual([
        { tokenSetId: 'brand', status: 'reference-only' },
      ]);
      expect(tokenTheme.has('group')).toBe(false);
      expect(tokenTheme.has('themeGroupName')).toBe(false);
      expect(tokenTheme.has('selectedSets')).toBe(false);

      const tokenThemeGroup = doc.ydoc
        .getMap<Y.Map<unknown>>('themeGroups')
        .get('scheme')!;
      expect(tokenThemeGroup.get('themeIds')).toEqual(['dark']);
      expect(tokenThemeGroup.has('modeIds')).toBe(false);
      expect(doc.ydoc.getMap<string>('activeThemes').get('scheme')).toBe(
        'dark',
      );
    } finally {
      await doc.destroy();
    }
  });

  it.each([
    ['missing', undefined],
    ['superseded', 4],
    ['different', 99],
  ] as const)(
    'rejects a %s schema version without changing persisted state',
    async (_label, version) => {
      const source = new Y.Doc();
      const meta = source.getMap<unknown>('meta');
      meta.set('workspaceId', 'schema-failure');
      if (version !== undefined) meta.set('storeVersion', version);
      const diagnostic = await WorkspaceTesting.inspectUpdateGate(
        { workspaceId: `schema-${String(version)}` },
        Y.encodeStateAsUpdate(source),
      );

      expect(diagnostic.error).toBeInstanceOf(WorkspaceSchemaVersionError);
      expect((diagnostic.error as WorkspaceSchemaVersionError).version).toBe(
        version,
      );
      expect(diagnostic.stateChanged).toBe(false);
      expect(diagnostic.stateVectorChanged).toBe(false);
      expect(diagnostic.afterFailure).toEqual(diagnostic.beforeGate);
    },
  );

  it('rejects legacy Token roots even when they forge the current version', async () => {
    const source = new Y.Doc();
    source.getMap<unknown>('meta').set('storeVersion', 6);
    source.getMap<unknown>('pluginData').set('schemaVersion', 1);
    source.getMap<unknown>('sets').set('legacy', true);
    const diagnostic = await WorkspaceTesting.inspectUpdateGate(
      { workspaceId: 'legacy-token-roots' },
      Y.encodeStateAsUpdate(source),
    );

    expect(diagnostic.error).toBeInstanceOf(WorkspaceSchemaVersionError);
    expect((diagnostic.error as Error).message).toContain('unknown root sets');
    expect(diagnostic.stateChanged).toBe(false);
    expect(diagnostic.stateVectorChanged).toBe(false);
  });

  it('fails closed when the requested persistence provider constructor throws', async () => {
    const diagnostic = await WorkspaceTesting.inspectPersistentOpenFailure(
      { workspaceId: 'persistence-constructor-failure' },
      () => {
        throw new Error('constructor failed');
      },
    );

    expect(diagnostic.error).toBeInstanceOf(WorkspacePersistenceError);
    expect(diagnostic.hasPersistence).toBe(false);
    expect(diagnostic.attachments).toEqual({
      pageObserverAttached: false,
      undoInitialized: false,
      tokenStoreInitialized: false,
    });
    expect(Y.decodeStateVector(diagnostic.stateVector).size).toBe(0);
  });

  it.each([false, true])(
    'destroys a provider exactly once and does not bootstrap when sync rejects (partial=%s)',
    async (partial) => {
      const destroy = vi.fn(async () => undefined);
      const diagnostic = await WorkspaceTesting.inspectPersistentOpenFailure(
        { workspaceId: `persistence-sync-failure-${String(partial)}` },
        (_dbName, ydoc) => ({
          ...unusedPersistenceLifecycle,
          whenSynced: async () => {
            if (partial) {
              const source = new Y.Doc();
              source.getMap<unknown>('meta').set('storeVersion', 1);
              source.getMap<unknown>('partial').set('arrived', true);
              Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(source));
            }
            throw new Error('sync failed');
          },
          destroy,
        }),
      );

      expect(diagnostic.error).toBeInstanceOf(WorkspacePersistenceError);
      expect(diagnostic.hasPersistence).toBe(false);
      expect(diagnostic.attachments.tokenStoreInitialized).toBe(false);
      expect(destroy).toHaveBeenCalledOnce();
      const hydrated = new Y.Doc();
      Y.applyUpdate(hydrated, diagnostic.update);
      expect(hydrated.getMap<unknown>('meta').get('storeVersion')).toBe(
        partial ? 1 : undefined,
      );
      expect(hydrated.getMap<unknown>('pages').size).toBe(0);
    },
  );

  it('preserves a schema error after successful persistence sync and destroys once', async () => {
    const destroy = vi.fn(async () => undefined);
    const diagnostic = await WorkspaceTesting.inspectPersistentOpenFailure(
      { workspaceId: 'persistence-schema-failure' },
      (_dbName, ydoc) => ({
        ...unusedPersistenceLifecycle,
        whenSynced: async () => {
          const source = new Y.Doc();
          source.getMap<unknown>('meta').set('storeVersion', 99);
          Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(source));
        },
        destroy,
      }),
    );

    expect(diagnostic.error).toBeInstanceOf(Error);
    expect(diagnostic.error).not.toBeInstanceOf(WorkspacePersistenceError);
    expect(destroy).toHaveBeenCalledOnce();
    expect(diagnostic.attachments.tokenStoreInitialized).toBe(false);
  });

  it('preserves the primary schema error while completing teardown when provider destroy rejects', async () => {
    const cleanupFailure = new Error('provider cleanup failed');
    const destroy = vi.fn(async () => {
      throw cleanupFailure;
    });
    const diagnostic = await WorkspaceTesting.inspectPersistentOpenFailure(
      { workspaceId: 'persistence-schema-and-cleanup-failure' },
      (_dbName, ydoc) => ({
        ...unusedPersistenceLifecycle,
        whenSynced: async () => {
          const source = new Y.Doc();
          source.getMap<unknown>('meta').set('storeVersion', 99);
          Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(source));
        },
        destroy,
      }),
    );

    expect(diagnostic.error).toBeInstanceOf(WorkspaceSchemaVersionError);
    expect(destroy).toHaveBeenCalledOnce();
    expect(diagnostic.ydocDestroyed).toBe(true);
    expect(
      (diagnostic.error as Error & { cleanupErrors?: unknown[] }).cleanupErrors,
    ).toContain(cleanupFailure);
  });

  it('open() creates a doc with a seeded default page and no Token Sets', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    expect(doc.getPages()).toHaveLength(1);
    expect(doc.tokenStore.getSets().size).toBe(0);
    await doc.destroy();
  });

  it('addPage creates a new WorkspacePage; renamePage updates name', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const id = doc.addPage('Page 2');
    expect(doc.getPages()).toHaveLength(2);
    doc.renamePage(id, 'Renamed');
    expect(doc.getPage(id)?.name).toBe('Renamed');
    await doc.destroy();
  });

  it('starts the first page and every newly added page in the empty-canvas intro', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'empty-intro-pages',
    });
    const firstPage = doc.getPages()[0]!;
    const secondPageId = doc.addPage('Page 2');

    expect(firstPage.emptyCanvasIntroPending).toBe(true);
    expect(doc.getPage(secondPageId)?.emptyCanvasIntroPending).toBe(true);

    await doc.destroy();
  });

  it('consumes the empty-canvas intro permanently when the first node is created', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'empty-intro-consumed',
    });
    const page = doc.getPages()[0]!;
    const onPagesChanged = vi.fn();
    const unsubscribe = doc.subscribePages(onPagesChanged);

    page.sceneGraph.addNode(makeRect('first-node'));

    expect(page.emptyCanvasIntroPending).toBe(false);
    expect(onPagesChanged).toHaveBeenCalled();

    await doc.undo.undoAsync();
    expect(page.sceneGraph.getRootIds()).toHaveLength(0);
    expect(page.emptyCanvasIntroPending).toBe(false);

    page.sceneGraph.addNode(makeRect('later-node'));
    page.sceneGraph.removeNode('later-node');
    expect(page.sceneGraph.getRootIds()).toHaveLength(0);
    expect(page.emptyCanvasIntroPending).toBe(false);

    unsubscribe();
    await doc.destroy();
  });

  it('leaves a received first node\'s intro removal to its writer', async () => {
    const writer = await WorkspaceTesting.open({ workspaceId: 'empty-intro-writer' });
    const reader = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'empty-intro-reader' },
      Y.encodeStateAsUpdate(writer.ydoc),
    );
    const page = writer.getPages()[0]!;
    const updates: Uint8Array[] = [];
    writer.ydoc.on('update', (update: Uint8Array) => updates.push(update));
    const reconciled = vi.fn();
    reader.ydoc.on('update', (_update: Uint8Array, origin: unknown) => {
      if (origin === EMPTY_CANVAS_INTRO_RECONCILE_ORIGIN) reconciled();
    });

    page.sceneGraph.addNode(makeRect('first-node'));
    const [nodeUpdate, ...rest] = updates;
    Y.applyUpdate(reader.ydoc, nodeUpdate!, 'remote');
    const received = reader.getPage(page.id)!;
    expect(received.sceneGraph.getNode('first-node')).toBeDefined();
    expect(received.emptyCanvasIntroPending).toBe(true);
    for (const update of rest) Y.applyUpdate(reader.ydoc, update, 'remote');
    expect(received.emptyCanvasIntroPending).toBe(false);
    expect(reconciled).not.toHaveBeenCalled();

    await Promise.all([reader.destroy(), writer.destroy()]);
  });

  it('keeps the empty-canvas intro when first-node creation rolls back', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'empty-intro-atomic-rollback',
    });
    const page = doc.getPages()[0]!;

    await expect(
      doc.atomic('Rejected first node', () => {
        page.sceneGraph.addNode(makeRect('rolled-back-first-node'));
        throw new Error('reject first node');
      }),
    ).rejects.toMatchObject({ rolledBack: true });

    expect(page.sceneGraph.getRootIds()).toHaveLength(0);
    expect(page.emptyCanvasIntroPending).toBe(true);

    await doc.destroy();
  });

  it('consumes the empty-canvas intro independently for each page', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'empty-intro-independent',
    });
    const firstPage = doc.getPages()[0]!;
    const secondPageId = doc.addPage('Page 2');
    const secondPage = doc.getPage(secondPageId)!;

    firstPage.sceneGraph.addNode(makeRect('first-page-node'));

    expect(firstPage.emptyCanvasIntroPending).toBe(false);
    expect(secondPage.emptyCanvasIntroPending).toBe(true);

    await doc.destroy();
  });

  it('shows the intro for an empty page duplicate but not for a duplicate with content', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'empty-intro-duplicates',
    });
    const source = doc.getPages()[0]!;

    const emptyCopyId = doc.duplicatePage(source.id);
    expect(doc.getPage(emptyCopyId)?.emptyCanvasIntroPending).toBe(true);

    source.sceneGraph.addNode(makeRect('source-node'));
    const populatedCopyId = doc.duplicatePage(source.id);
    expect(doc.getPage(populatedCopyId)?.emptyCanvasIntroPending).toBe(false);

    await doc.destroy();
  });

  it('removePage clears from index + registries', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const id = doc.addPage('Extra');
    doc.removePage(id);
    expect(doc.getPage(id)).toBeUndefined();
    await doc.destroy();
  });

  it('undo reverts a node add', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;
    page.sceneGraph.addNode({
      id: 'n1',
      type: 'rect',
      name: 'Rect',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
      },
    });
    expect(page.sceneGraph.getNode('n1')).toBeDefined();
    doc.undo.undo();
    expect(page.sceneGraph.getNode('n1')).toBeUndefined();
    await doc.destroy();
  });

  it('bootstrap writes are not tracked by undo', async () => {
    // Seed runs through a dedicated origin. User's first undo must not
    // revert the default page.
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    expect(doc.getPages()).toHaveLength(1);
    expect(doc.undo.canUndo()).toBe(false);
    await doc.destroy();
  });

  it('open() with persistence hydrates previously-saved pages without duplicating', async () => {
    // Regression: previously the constructor auto-seeded a page, which
    // collided with `attachPersistence`'s merged state on subsequent
    // visits — each re-entry added one more page. With `open()`, seeding
    // waits for sync to complete so the persisted state is the only source
    // of truth when the IDB is non-empty. Use a UUID workspaceId so this
    // test has its own IDB scope isolated from other runs.
    const workspaceId = `hot-start-${crypto.randomUUID()}`;

    const doc1 = await WorkspaceDoc.open({ workspaceId });
    expect(doc1.getPages()).toHaveLength(1);
    const firstPageId = doc1.getPages()[0]!.id;
    await doc1.destroy();

    // Second visit — same workspace id, same IDB. Must not double-seed.
    const doc2 = await WorkspaceDoc.open({ workspaceId });
    expect(doc2.getPages()).toHaveLength(1);
    expect(doc2.getPages()[0]!.id).toBe(firstPageId);
    await doc2.destroy();

    // Third visit — still one page.
    const doc3 = await WorkspaceDoc.open({ workspaceId });
    expect(doc3.getPages()).toHaveLength(1);
    expect(doc3.getPages()[0]!.id).toBe(firstPageId);
    await doc3.destroy();
  });

  it('open() twice concurrently on the same workspaceId does not double-seed pages', async () => {
    // Regression for a StrictMode-driven bug: React 19 StrictMode mounts an
    // effect, unmounts, and remounts in dev — so `useBootstrapWorkspace`
    // fires `WorkspaceDoc.open({ workspaceId })` twice, in parallel, both
    // against the same IDB database. Before this was fixed, each parallel
    // open ran `bootstrapIfEmpty` independently: both saw an empty IDB,
    // both seeded a fresh page, and both persisted. On the next visit, the
    // user saw N+1 pages.
    //
    // With the open-time coalescing fix, concurrent opens share a single
    // in-flight doc, so only ONE seed occurs.
    const workspaceId = `concurrent-${crypto.randomUUID()}`;

    const [doc1, doc2] = await Promise.all([
      WorkspaceDoc.open({ workspaceId }),
      WorkspaceDoc.open({ workspaceId }),
    ]);

    expect(doc1.getPages()).toHaveLength(1);
    expect(doc2.getPages()).toHaveLength(1);

    // First mount destroys its doc (StrictMode cleanup); second mount keeps
    // using its doc. The persisted state must still be exactly one page.
    await doc1.destroy();
    await doc2.destroy();

    const doc3 = await WorkspaceDoc.open({ workspaceId });
    expect(
      doc3.getPages(),
      `expected exactly 1 persisted page, got ${doc3.getPages().length}`,
    ).toHaveLength(1);
    await doc3.destroy();
  });

  it('open → destroy → open within the StrictMode defer window returns the same doc', async () => {
    // Regression: in React 19 StrictMode the effect cleanup of mount #1
    // runs before mount #2's setup. If destroy() tore down synchronously,
    // mount #2's open() would create a brand-new WorkspaceDoc (and
    // SceneGraph) — leaving UI hooks attached to one graph while writes
    // landed on another. The doc-pool defers teardown so mount #2 reuses
    // the existing instance.
    const workspaceId = `defer-${crypto.randomUUID()}`;
    const doc1 = await WorkspaceDoc.open({ workspaceId });
    // Fire-and-forget like useBootstrapWorkspace's cleanup does — the
    // teardown is scheduled but won't run for ~100ms.
    void doc1.destroy();
    const doc2 = await WorkspaceDoc.open({ workspaceId });
    expect(doc2, 'mount #2 must reuse mount #1 within defer window').toBe(doc1);
    await doc2.destroy();
  });

  it('atomic attaches a label to the next undo entry', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;
    await doc.atomic('Add rect', () => {
      page.sceneGraph.addNode({
        id: 'n1',
        type: 'rect',
        name: 'R',
        parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
        },
      });
    });
    expect(doc.undo.canUndo()).toBe(true);
    expect(doc.undo.peekUndoLabel()).toBe('Add rect');
    await doc.destroy();
  });

  it('reorderPages changes the order returned by getPages', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const firstId = doc.getPages()[0]!.id;
    const secondId = doc.addPage('Second');
    const thirdId = doc.addPage('Third');
    expect(doc.getPages().map((p) => p.id)).toEqual([
      firstId,
      secondId,
      thirdId,
    ]);
    doc.reorderPages([thirdId, firstId, secondId]);
    expect(doc.getPages().map((p) => p.id)).toEqual([
      thirdId,
      firstId,
      secondId,
    ]);
    await doc.destroy();
  });

  it('duplicatePage produces a new id, preserves node count, fresh node ids, preserves hierarchy', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;
    // frame -> [childA, childB]
    page.sceneGraph.addNode(makeFrame('frame1'));
    page.sceneGraph.addNode(makeRect('childA', 'frame1', 'A'), 'frame1');
    page.sceneGraph.addNode(makeRect('childB', 'frame1', 'B'), 'frame1');
    const originalIds = [...page.sceneGraph.getAllNodes().keys()].sort();

    const newId = doc.duplicatePage(page.id);
    expect(newId).not.toBe(page.id);

    const newPage = doc.getPage(newId)!;
    expect(newPage).toBeDefined();
    const newIds = [...newPage.sceneGraph.getAllNodes().keys()].sort();

    // Same number of nodes.
    expect(newIds.length).toBe(originalIds.length);
    // All fresh ids — zero overlap with source.
    for (const id of newIds) {
      expect(originalIds).not.toContain(id);
    }

    // Hierarchy preserved: exactly one root frame with two children.
    const rootIds = newPage.sceneGraph.getRootIds();
    expect(rootIds).toHaveLength(1);
    const rootFrame = newPage.sceneGraph.getNode(rootIds[0]!);
    expect(rootFrame?.type).toBe('frame');
    const childIds = newPage.sceneGraph.getChildIds(rootIds[0]!);
    expect(childIds).toHaveLength(2);
    const childNames = childIds
      .map((id) => newPage.sceneGraph.getNode(id)?.name)
      .sort();
    expect(childNames).toEqual(['A', 'B']);

    await doc.destroy();
  });

  it('duplicates rich text as independently editable XML and preserves it through a workspace update', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'duplicate-rich-text',
    });
    try {
      const page = doc.getPages()[0]!;
      const text = createNode('text');
      text.components.text!.doc = buildTextDocFragment([
        {
          attrs: { textAlign: 'center', paragraphIndent: 12 },
          runs: [
            {
              text: 'Styled ',
              marks: [{ type: 'fontWeight', attrs: { value: 700 } }],
            },
            {
              text: 'copy',
              marks: [{ type: 'fontSize', attrs: { value: 28 } }],
            },
          ],
        },
        { runs: [] },
        {
          runs: [
            {
              text: 'Second paragraph',
              marks: [{ type: 'fontStyle', attrs: { value: 'italic' } }],
            },
          ],
        },
      ]);
      page.sceneGraph.addNode(text);
      const original = page.sceneGraph.getNode(text.id)!.components.text!.doc;
      const expected = textFragmentToPmJson(original);

      const copyId = doc.duplicatePage(page.id);
      const copy = doc.getPage(copyId)!;
      const copyNodeId = copy.sceneGraph.getRootIds()[0]!;
      const copied = copy.sceneGraph.getNode(copyNodeId)!.components.text!.doc;
      expect(copyNodeId).not.toBe(text.id);
      expect(copied).toBeInstanceOf(Y.XmlFragment);
      expect(copied).not.toBe(original);
      // Each text node's body is a document of its own.
      expect(copied.doc).not.toBe(original.doc);
      expect(copied.doc).not.toBe(doc.ydoc);
      expect(textFragmentToPmJson(copied)).toEqual(expected);

      const reopened = await WorkspaceTesting.openFromUpdate(
        { workspaceId: 'duplicate-rich-text-reopened' },
        Y.encodeStateAsUpdate(doc.ydoc),
      );
      try {
        const restored = reopened
          .getPage(copyId)!
          .sceneGraph.getNode(copyNodeId)!.components.text!.doc;
        expect(restored).toBeInstanceOf(Y.XmlFragment);
        expect(restored.doc).not.toBe(reopened.ydoc);
        expect(textFragmentToPmJson(restored)).toEqual(expected);
        await reopened.atomic('Edit reopened copy', () =>
          setPlainTextOnYFragment(restored, 'Independent copy'),
        );
        expect(textFragmentToPmJson(restored)).not.toEqual(expected);
        expect(
          textFragmentToPmJson(
            reopened.getPage(page.id)!.sceneGraph.getNode(text.id)!.components
              .text!.doc,
          ),
        ).toEqual(expected);
      } finally {
        await reopened.destroy();
      }

      await doc.atomic('Edit copy', () =>
        setPlainTextOnYFragment(copied, 'Independent copy'),
      );
      expect(textFragmentToPmJson(copied)).not.toEqual(expected);
      expect(textFragmentToPmJson(original)).toEqual(expected);
    } finally {
      await doc.destroy();
    }
  });

  it('does not put per-user canvas preferences in the document schema', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    expect(doc.ydoc.share.has('canvasBackground')).toBe(false);
    await doc.destroy();
  });

  it('atomic forces a coalesce boundary between calls', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;
    await doc.atomic('first', () => {
      page.sceneGraph.addNode({
        id: 'a',
        type: 'rect',
        name: 'A',
        parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
        },
      });
    });
    await doc.atomic('second', () => {
      page.sceneGraph.addNode({
        id: 'b',
        type: 'rect',
        name: 'B',
        parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
        },
      });
    });
    expect(page.sceneGraph.getNode('a')).toBeDefined();
    expect(page.sceneGraph.getNode('b')).toBeDefined();
    doc.undo.undo();
    expect(page.sceneGraph.getNode('b')).toBeUndefined();
    expect(page.sceneGraph.getNode('a')).toBeDefined();
    await doc.destroy();
  });
});

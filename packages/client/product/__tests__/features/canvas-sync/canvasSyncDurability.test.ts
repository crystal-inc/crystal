/**
 * What a designer needs before they will trust sync twice: a synchronization
 * record undo cannot reach, a pairing that survives closing Crystal, and a pause
 * that genuinely stops both directions.
 *
 * Everything here runs against a real `WorkspaceDoc`, a real
 * `WorkspaceActionRunner`, the real session and the real reconciler. Only the
 * socket and the far-side document are faked, and the far side uses the shipped
 * filter — so a test that ends quiet is evidence about the shipped code.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { BaseNode } from '@repo/engine';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { canvasSyncRecordsFor, type WorkspaceDoc } from '@repo/workspace';
import { parseStoredPairing, type StoredPairing } from '@repo/canvas-sync/record';
import { createCanvasSyncBridge, type CanvasSyncBridge } from '@/features/canvas-sync/canvasSyncBridge';
import { createWorkspaceDocumentPort } from '@/features/canvas-sync/workspaceDocumentPort';
import { fakeLocalBridge, type FakeLocalBridge } from './_fakeLocalBridge';
import { fakeCanvasClient, type ClientNode, type FakeCanvasClient } from './_fakeCanvasClient';

/** Where the paired file lives, as its client reports it. */
const FIGMA_URL = 'https://www.figma.com/design/aBcD1234efGH/Cover';

/** The two rectangles both sides start from. */
const PAGE: Record<string, Partial<ClientNode>> = {
  'fig-1': { kind: 'rect', index: 0, properties: { name: 'Hero', x: 0, y: 0 } },
  'fig-2': { kind: 'rect', index: 1, properties: { name: 'Badge', x: 300, y: 300 } },
};

interface Harness {
  readonly doc: WorkspaceDoc;
  readonly bridge: FakeLocalBridge;
  readonly sync: CanvasSyncBridge;
  readonly client: FakeCanvasClient;
  readonly pageId: string;
}

describe('canvas sync — a pairing a designer can trust twice', () => {
  let harness: Harness;
  let open: WorkspaceDoc[];

  /** Everything above the socket, wired to one document. */
  const wire = (doc: WorkspaceDoc): Omit<Harness, 'client'> => {
    const pageId = doc.getPages()[0]!.id;
    const bridge = fakeLocalBridge();
    const sync = createCanvasSyncBridge({
      bridge: bridge.host,
      document: createWorkspaceDocumentPort({ doc }),
      records: canvasSyncRecordsFor(doc),
      host: { name: 'Crystal', version: 'test' },
    });
    return { doc, bridge, sync, pageId };
  };

  const client = (
    bridge: FakeLocalBridge,
    connectionId: string,
    nodes: Record<string, Partial<ClientNode>> = PAGE,
  ): FakeCanvasClient =>
    fakeCanvasClient({
      bridge,
      connectionId,
      fileKey: 'client-file-1',
      fileName: 'Cover',
      // What a client sends when its host will say where its file lives. Crystal
      // never stores this string — it rebuilds its own from the parts it
      // recognises — which is why the assertions below name the REBUILT one.
      fileUrl: FIGMA_URL,
      pageKey: 'client-page-1',
      pageName: 'Cover',
      nodes,
    });

  beforeEach(async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `canvas-sync-durable-${Math.random().toString(36).slice(2)}`,
    });
    open = [doc];
    const wired = wire(doc);
    await wired.sync.start();
    harness = { ...wired, client: client(wired.bridge, 'c1') };
    // The client's page is authoritative, so every correspondence is one this
    // pairing built rather than one it inferred.
    await harness.client.pair('client');
    await harness.bridge.settle();
  });

  afterEach(async () => {
    await harness.sync.stop();
    for (const doc of open) await doc.destroy();
  });

  /**
   * The scene graph of the page the pairing is ON, read live — see the same
   * helper in `canvasSyncChain.test.ts` for why the id is not captured.
   */
  const graph = (doc = harness.doc) => doc.getPages()[0]!.sceneGraph;
  const built = (name: string, doc = harness.doc): BaseNode =>
    [...graph(doc).getAllNodes().values()].find((node) => node.name === name)!;

  /** A person moving something on the Crystal canvas, as one labeled action. */
  const moveInCrystal = async (name: string, x: number, y: number): Promise<void> => {
    const id = built(name).id;
    await harness.doc.atomic('Move', () => {
      graph().updateComponent(id, 'transform', { x, y });
    });
    await harness.bridge.settle();
  };

  const record = (doc = harness.doc): StoredPairing => {
    const [value] = [...canvasSyncRecordsFor(doc).read().values()];
    const parsed = parseStoredPairing(value);
    if (parsed === null) throw new Error('the document holds no readable pairing record');
    return parsed;
  };

  const pairingId = (): string => harness.sync.pairings()[0]!.pairingId;

  describe('a synchronization record undo cannot reach', () => {
    it('survives undoing the very design change it describes', async () => {
      const hero = built('Hero').id;
      expect(record().nodes[hero]?.isSynchronized).toEqual({ figma: true });

      // The client goes away, so a move made now cannot land — and the record
      // says exactly that. This is what makes the assertion after the undo
      // mean something: the value it must NOT be rolled back to is different.
      harness.bridge.disconnect('c1');
      await moveInCrystal('Hero', 420, 260);
      expect(record().nodes[hero]?.isSynchronized).toEqual({ figma: false });
      const outstanding = record();

      harness.doc.undo.undo();

      // Read with nothing awaited in between: this is the state the undo itself
      // left behind, before any reconcile could rewrite it.
      expect(built('Hero').components.transform).toMatchObject({ x: 0, y: 0 });
      expect(record()).toEqual(outstanding);
      expect(record().nodes[hero]?.isSynchronized).toEqual({ figma: false });
    });

    it('spends no undo entry of its own, so Cmd-Z stays the designer’s', async () => {
      const depth = harness.doc.undo.manager.undoStack.length;

      await moveInCrystal('Hero', 12, 12);
      await moveInCrystal('Hero', 24, 24);

      // Two moves, two entries. The record was rewritten several times in
      // between and contributed none.
      expect(harness.doc.undo.manager.undoStack.length).toBe(depth + 2);
    });

    it('is re-derived from state after an undo, rather than replayed from it', async () => {
      await moveInCrystal('Hero', 420, 260);
      expect(harness.client.position('fig-1').x).toBeCloseTo(420, 3);

      harness.doc.undo.undo();
      await harness.bridge.settle();

      // The undo is an ordinary change to the page, so the two sides converge on
      // where the page IS. Nothing was replayed: the record never held an
      // operation to replay.
      expect(harness.client.position('fig-1').x).toBeCloseTo(0, 3);
      expect(record().nodes[built('Hero').id]?.isSynchronized).toEqual({ figma: true });
    });
  });

  describe('a pairing that survives closing Crystal', () => {
    /** Tear the document down and open a fresh one from its persisted state. */
    const reopen = async (nodes: Record<string, Partial<ClientNode>> = PAGE): Promise<Harness> => {
      const update = Y.encodeStateAsUpdate(harness.doc.ydoc);
      await harness.sync.stop();
      await harness.doc.destroy();
      open = [];

      const reopened = await WorkspaceTesting.openFromUpdate(
        { workspaceId: `canvas-sync-durable-${Math.random().toString(36).slice(2)}` },
        update,
      );
      open = [reopened];
      const wired = wire(reopened);
      await wired.sync.start();
      const next: Harness = { ...wired, client: client(wired.bridge, 'c2', nodes) };
      harness = next;
      return next;
    };

    it('comes back paired before the other tool has even connected', async () => {
      const before = harness.sync.pairings()[0];
      const after = (await reopen()).sync.pairings()[0];

      expect(after).toMatchObject({
        pairingId: before!.pairingId,
        fileKey: 'client-file-1',
        fileName: 'Cover',
        target: 'figma',
        connected: false,
        // The credential deliberately did NOT survive: a workspace document
        // synchronizes to everyone who can open it.
        sessionToken: null,
      });
      expect(after!.mappedNodes).toBe(before!.mappedNodes);
    });

    it('reconciles on reconnect without duplicating or dropping a single element', async () => {
      const namesBefore = [...graph().getAllNodes().values()].map((node) => node.name).sort();

      const next = await reopen();
      await next.client.pair('client');
      await next.bridge.settle();

      expect([...graph().getAllNodes().values()].map((node) => node.name).sort()).toEqual(namesBefore);
      expect(next.sync.pairings()[0]?.connected).toBe(true);
      expect(next.sync.pairings()[0]?.unsynchronizedNodes).toBe(0);
    });

    it('carries an edit made while the other tool was away across the restart', async () => {
      // Crystal is edited with nothing connected, so the change is outstanding
      // when the application closes.
      harness.bridge.disconnect('c1');
      await moveInCrystal('Hero', 420, 260);
      expect(harness.sync.pairings()[0]?.unsynchronizedNodes).toBe(1);

      const next = await reopen();
      await next.client.pair('client');
      await next.bridge.settle();

      // The client comes back holding the page as it was before that edit. The
      // record is what says who moved: Crystal's edit crosses rather than being
      // read as the client having moved it back.
      expect(next.client.position('fig-1').x).toBeCloseTo(420, 3);
      expect(next.client.position('fig-1').y).toBeCloseTo(260, 3);
      expect(built('Hero').components.transform).toMatchObject({ x: 420, y: 260 });
    });

    it('carries an edit the other tool made while Crystal was closed', async () => {
      const next = await reopen();
      next.client.change('fig-2', { x: 700, y: 700 });
      await next.client.pair('client');
      await next.bridge.settle();

      // Recorded as agreed when Crystal closed, so the difference can only be
      // the client's — and it lands.
      expect(built('Badge').components.transform).toMatchObject({ x: 700, y: 700 });
    });

    it('does not adopt the reversed child order held by a client created before the seat fix', async () => {
      await harness.client.create('fig-card', { kind: 'frame', index: 2, properties: { name: 'Card' } });
      for (const [index, name] of ['Title', 'Body', 'Footer'].entries()) {
        await harness.client.create(`fig-${name.toLowerCase()}`, {
          parentKey: 'fig-card', index, properties: { name },
        });
      }
      await harness.bridge.settle();

      const records = canvasSyncRecordsFor(harness.doc);
      const [storedEntry] = [...records.read()];
      if (storedEntry === undefined) throw new Error('the pairing wrote no record');
      const [recordKey, stored] = storedEntry;
      const { seatOrderVersion: _current, ...legacy } = stored as StoredPairing;
      records.write(recordKey, legacy);

      const card = built('Card');
      const childNames = (): readonly string[] =>
        graph().getChildIds(card.id).map((id) => graph().getNode(id)?.name ?? '');
      expect(childNames()).toEqual(['Title', 'Body', 'Footer']);

      const legacyReversed = {
        ...PAGE,
        'fig-card': { kind: 'frame', index: 2, properties: { name: 'Card' } },
        'fig-title': { parentKey: 'fig-card', index: 2, properties: { name: 'Title' } },
        'fig-body': { parentKey: 'fig-card', index: 1, properties: { name: 'Body' } },
        'fig-footer': { parentKey: 'fig-card', index: 0, properties: { name: 'Footer' } },
      } satisfies Record<string, Partial<ClientNode>>;

      // A restored legacy pairing can persist again before its client returns.
      // That write must not claim the migration ran merely because Crystal was
      // edited while the client was absent.
      await reopen(legacyReversed);
      await moveInCrystal('Hero', 10, 10);
      expect(record().seatOrderVersion).toBe(1);

      // Reconnecting while paused is still not a migration: no reconcile ran.
      // Restart once more before Resume to prove the durable legacy marker was
      // not consumed by the paused client's whole-file report.
      harness.sync.pause(pairingId());
      const paused = await reopen(legacyReversed);
      await paused.client.pair('client');
      await paused.bridge.settle();
      expect(record().seatOrderVersion).toBe(1);

      const next = await reopen(legacyReversed);
      await next.client.pair('client');
      await next.bridge.settle();
      await next.sync.resume(pairingId());
      await next.bridge.settle();

      expect(childNames()).toEqual(['Title', 'Body', 'Footer']);
      expect(record().seatOrderVersion).toBe(2);

      const genuinelyReordered = {
        ...legacyReversed,
        'fig-title': { parentKey: 'fig-card', index: 1, properties: { name: 'Title' } },
        'fig-body': { parentKey: 'fig-card', index: 0, properties: { name: 'Body' } },
        'fig-footer': { parentKey: 'fig-card', index: 2, properties: { name: 'Footer' } },
      } satisfies Record<string, Partial<ClientNode>>;
      const afterMigration = await reopen(genuinelyReordered);
      await afterMigration.client.pair('client');
      await afterMigration.bridge.settle();

      expect(childNames()).toEqual(['Body', 'Title', 'Footer']);
    });

    describe('coming back is one press in Crystal', () => {
      /** The press a person here gives, through the same call the panel makes. */
      const press = async (allow = true): Promise<void> => {
        const [request] = harness.sync.returnRequests();
        if (request === undefined) throw new Error('Crystal put no return question to anybody');
        await harness.sync.decideReturn(request.requestId, allow);
        await harness.bridge.settle();
      };

      it('returns to the pairing the document remembers, and rebuilds nothing', async () => {
        const namesBefore = [...graph().getAllNodes().values()].map((node) => node.name).sort();
        const before = harness.sync.pairings()[0]!;

        const next = await reopen();
        // The ask comes first and needs no pairing, which is the whole reason it
        // exists: a client that had to be paired to ask could not answer the
        // question the ask is for.
        expect(await next.client.askIfReconnectable()).toBe(true);
        await next.client.reconnect();
        await next.bridge.settle();

        // Nothing is bound yet. This is the criterion, against a real document:
        // a client with a stored token, everything else in its favour, and
        // nobody having pressed anything.
        expect(next.sync.pairings()[0]).toMatchObject({ connected: false, sessionToken: null });
        expect(next.sync.returnRequests()).toHaveLength(1);
        // And Crystal names what it would bind, before the press rather than
        // after it.
        expect(next.sync.returnRequests()[0]).toMatchObject({ fileName: 'Cover', target: 'figma' });

        await press();

        expect(next.client.sentKinds).not.toContain('file.pair');
        expect(next.sync.pairings()[0]).toMatchObject({
          pairingId: before.pairingId,
          connected: true,
          unsynchronizedNodes: 0,
          mappedNodes: before.mappedNodes,
        });
        // Nothing was adopted: every element is the one it was, by name and by
        // id, so no correspondence was rebuilt from the other side.
        expect([...graph().getAllNodes().values()].map((node) => node.name).sort()).toEqual(namesBefore);
      });

      it('gets a client home that cannot say which file it is', async () => {
        // THE ticket, against a real document. Figma tells a plugin which file
        // it is in only under `enablePrivatePluginApi`, which the public
        // Community artifact does not ask for — so a gate requiring that address
        // was off on the only distribution this will ship to. A press needs no
        // address.
        //
        // "Does not ask", rather than "cannot ask": what Figma documents is the
        // grant, and it documents nothing about a Community submission that asks
        // anyway. The rejection this comment used to state as a rule has no
        // source but community forum posts, and it is written down as the belief
        // it is in `@repo/canvas-sync`'s `figma-client/artifact.ts`. Nothing here
        // depends on which way it turns out: the release build does not ask, so
        // both answers are no either way, which is exactly why the gate could not
        // rest on them.
        const next = await reopen();
        const community = fakeCanvasClient({
          bridge: next.bridge,
          connectionId: 'c3',
          fileKey: 'client-file-1',
          fileName: 'Cover',
          pageKey: 'client-page-1',
          pageName: 'Cover',
          nodes: PAGE,
        });

        expect(await community.askIfReconnectable()).toBe(true);
        await community.reconnect();
        await next.bridge.settle();

        expect(community.lastRefusal()).toBeNull();
        expect(next.sync.pairings()[0]?.connected).toBe(false);

        await press();

        expect(next.sync.pairings()[0]?.connected).toBe(true);
        // It returned rather than pairing, so nothing could have been rebuilt.
        expect(community.sentKinds).not.toContain('file.pair');
        // And no address was invented on the way in.
        expect(next.sync.pairings()[0]?.fileLink?.webUrl).toBe(FIGMA_URL);
      });

      it('turns a client away when the press says no, and binds nothing', async () => {
        const next = await reopen();
        await next.client.reconnect();
        await next.bridge.settle();

        await press(false);

        expect(next.client.lastRefusal()).toBe('ReturnDeclined');
        expect(next.sync.returnRequests()).toEqual([]);
        expect(next.sync.pairings()[0]).toMatchObject({ connected: false, sessionToken: null });
      });

      it('refuses a DIFFERENT file the same plugin reports, with the same internal key', async () => {
        const next = await reopen();
        const otherFile = fakeCanvasClient({
          bridge: next.bridge,
          connectionId: 'c4',
          // The same internal key, because that is what `figma.root.id` is.
          fileKey: 'client-file-1',
          fileName: 'Someone else’s file',
          fileUrl: 'https://www.figma.com/design/zZzZ9999zZzZ/Someone-elses-file',
          pageKey: 'other-page',
          pageName: 'Other',
          nodes: { 'fig-9': { kind: 'rect', index: 0, properties: { name: 'From the other file' } } },
        });

        expect(await otherFile.askIfReconnectable()).toBe(false);
        await otherFile.reconnect();
        await next.bridge.settle();

        expect(otherFile.lastRefusal()).toBe('NotReconnectable');
        // Nothing of the other file reached the document.
        expect([...graph().getAllNodes().values()].map((node) => node.name)).not.toContain('From the other file');
      });

      it('refuses a caller with no stored prior pairing, and pairs nothing', async () => {
        // The criterion, against a real document. Without this condition,
        // "connect without a code when we are sure" means any local caller
        // connects without a code.
        harness.sync.unpair(pairingId());
        expect(harness.sync.pairings()).toEqual([]);

        expect(await harness.client.askIfReconnectable()).toBe(false);
        await harness.client.reconnect();
        await harness.bridge.settle();

        expect(harness.client.lastRefusal()).toBe('NotReconnectable');
        expect(harness.sync.pairings()).toEqual([]);
      });

      it('keeps the way back to the file across the restart, and takes it away when unpaired', async () => {
        // Stored as a URL Crystal built, never the one the client sent — the
        // record ends up in a collaborative document, so what a button opens
        // must not be a value anyone else could choose.
        expect(record().fileUrl).toBe(FIGMA_URL);
        expect(harness.sync.pairings()[0]?.fileLink).toMatchObject({
          target: 'figma',
          desktopUrl: 'figma://design/aBcD1234efGH/Cover',
          webUrl: FIGMA_URL,
        });

        const next = await reopen();
        expect(next.sync.pairings()[0]?.fileLink?.desktopUrl).toBe('figma://design/aBcD1234efGH/Cover');

        // Unpairing forgets the correspondence deliberately. A link back to the
        // file must not outlive it.
        next.sync.unpair(next.sync.pairings()[0]!.pairingId);
        expect(next.sync.pairings()).toEqual([]);
        expect([...canvasSyncRecordsFor(next.doc).read().values()]).toEqual([]);
      });
    });
  });

  describe('a pause that genuinely stops both directions', () => {
    it('sends nothing to the other tool while it holds', async () => {
      harness.sync.pause(pairingId());

      await moveInCrystal('Hero', 420, 260);

      expect(harness.client.position('fig-1')).toMatchObject({ x: 0, y: 0 });
    });

    it('applies nothing to the document while it holds', async () => {
      harness.sync.pause(pairingId());

      await harness.client.drag('fig-2', 700, 700);
      await harness.bridge.settle();

      expect(built('Badge').components.transform).toMatchObject({ x: 300, y: 300 });
    });

    it('resumes by reconciling both pages as they are, in one action each way', async () => {
      const depth = harness.doc.undo.manager.undoStack.length;
      harness.sync.pause(pairingId());

      // Both sides move, on different nodes, several times each.
      await moveInCrystal('Hero', 100, 100);
      await moveInCrystal('Hero', 200, 200);
      await moveInCrystal('Hero', 420, 260);
      await harness.client.drag('fig-2', 500, 500);
      await harness.client.drag('fig-2', 700, 700);
      await harness.bridge.settle();

      await harness.sync.resume(pairingId());
      await harness.bridge.settle();

      // Each side ends where the other's hand left it — and the document grew
      // exactly ONE entry for the whole resume, not one per edit missed. A queue
      // drained after a pause would have produced a step per operation.
      expect(harness.client.position('fig-1').x).toBeCloseTo(420, 3);
      expect(harness.client.position('fig-1').y).toBeCloseTo(260, 3);
      expect(built('Badge').components.transform).toMatchObject({ x: 700, y: 700 });
      expect(harness.doc.undo.manager.undoStack.length).toBe(depth + 3 + 1);
      expect(harness.sync.pairings()[0]?.paused).toBe(false);
      expect(harness.sync.pairings()[0]?.unsynchronizedNodes).toBe(0);
    });

    it('unpairs by forgetting the correspondence and the record together', async () => {
      harness.sync.unpair(pairingId());

      expect(harness.sync.pairings()).toEqual([]);
      expect(canvasSyncRecordsFor(harness.doc).read().size).toBe(0);

      // The two pages diverge from here: a move in Crystal reaches nobody.
      await moveInCrystal('Hero', 420, 260);
      expect(harness.client.position('fig-1')).toMatchObject({ x: 0, y: 0 });
    });
  });
});

import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  MAX_NODE_NAME_LENGTH,
  createNode,
  type BaseNode,
} from '@repo/engine/nodes';
import { moveNodePreservingWorldPosition } from '@repo/engine/operations';
import type { SourceImportIR } from '@repo/engine/import';
import type { ProgramDefinition } from '@repo/paint';
import { computeImageHash } from '@repo/shared';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  beginPlaceholderImport,
  PlaceholderImportAbandoned,
} from '../../src/import/placeholderImport';
import type { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';

/** A page frame with rows of rects, and a second root beside it. */
function ir(): SourceImportIR {
  const nodes: BaseNode[] = [];
  const add = (
    id: string,
    type: 'frame' | 'rect',
    parentId: string | null,
    transform: { x: number; y: number; width: number; height: number },
  ) => {
    const node = createNode(type, { transform });
    node.id = id;
    node.name = id;
    node.parentId = parentId;
    nodes.push(node);
  };
  add('page', 'frame', null, { x: 500, y: 300, width: 1440, height: 2000 });
  for (let r = 0; r < 30; r++) {
    add(`row-${r}`, 'frame', 'page', {
      x: 0,
      y: r * 60,
      width: 1440,
      height: 60,
    });
    for (let c = 0; c < 10; c++)
      add(`rect-${r}-${c}`, 'rect', `row-${r}`, {
        x: c * 100,
        y: 0,
        width: 80,
        height: 40,
      });
  }
  add('set', 'frame', null, { x: 2040, y: 300, width: 400, height: 300 });
  return {
    pages: [
      {
        meta: { name: 'Imported' },
        nodes,
        rootIds: ['page', 'set'],
        imageNodeAssets: new Map(),
      },
    ],
    assets: new Map(),
    warnings: [],
  };
}

const slices = (onYield: () => void | Promise<void> = () => {}) => ({
  budgetMs: 0,
  yield: async () => {
    await onYield();
  },
});

async function open() {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  return { doc, page, graph: page.sceneGraph };
}

const place = async (
  job: Awaited<ReturnType<typeof beginPlaceholderImport>>,
  each: ReturnType<typeof slices>,
) => {
  await job.place(ir(), each);
  await job.write(each, { hidden: true });
};

const begin = (doc: WorkspaceDoc, pageId: string) =>
  beginPlaceholderImport(doc, {
    label: 'Import web page',
    pageId,
    frame: { x: 100, y: 100, width: 1440, height: 900, name: 'example.com' },
  });

describe('placeholder import', () => {
  it('holds a real frame, writes hidden, and lands where the frame was moved, as one undo step', async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id);
    const [frame] = job.placeholderIds();
    expect(graph.getNode(frame!)!.name).toBe('example.com');

    let turns = 0;
    await place(
      job,
      slices(async () => {
        // The user moves the frame mid-write (counted once both frames are
        // placed); the edit is not held back.
        if (job.placeholderIds().length < 2 || ++turns !== 4) return;
        await doc.atomic('Move', () =>
          graph.updateComponent(frame!, 'transform', { x: 700, y: 40 }),
        );
      }),
    );
    // Content is in the document, hidden; both placeholders are shown.
    expect(graph.getNode('page')!.components.appearance.visible).toBe(false);
    expect(graph.getNode('set')!.components.appearance.visible).toBe(false);
    expect(job.placeholderIds()).toHaveLength(2);
    expect(graph.getNode(frame!)!.components.transform.height).toBe(2000);

    const shown = job.reveal()!;
    expect([...shown.values()].sort()).toEqual(['page', 'set']);
    expect(job.placeholderIds().every((id) => !graph.getNode(id))).toBe(true);
    const pageRoot = graph.getNode('page')!;
    expect(pageRoot.components.appearance.visible).toBe(true);
    expect(pageRoot.components.transform).toMatchObject({ x: 700, y: 40 });
    // It keeps its own name, not the one its frame first showed.
    expect(pageRoot.name).toBe('page');
    // The second root kept its own place, beside where the page started.
    expect(graph.getNode('set')!.components.transform).toMatchObject({
      x: 100 + 2040 - 500,
      y: 100,
    });

    // The frame and its move were never undoable; the import is one step.
    expect(doc.undo.history.undoDepth).toBe(1);
    expect(doc.undo.peekUndoLabel()).toBe('Import web page');
    await doc.undo.undoAsync();
    expect(graph.getAllNodes().size).toBe(0);
    await doc.undo.redoAsync();
    expect(graph.getNode('page')!.components.appearance.visible).toBe(true);
    expect(graph.getNode('page')!.components.transform).toMatchObject({
      x: 700,
      y: 40,
    });
    expect(graph.getNode(frame!)).toBeUndefined();
    await doc.destroy();
  });

  it('cuts a layer name past the limit as it writes', async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id);
    const source = ir();
    const nodes = source.pages[0]!.nodes as BaseNode[];
    nodes.find((node) => node.id === 'rect-0-0')!.name = 'n'.repeat(
      MAX_NODE_NAME_LENGTH + 1,
    );

    await job.place(source, slices());
    await job.write(slices(), { hidden: true });

    expect(graph.getNode('rect-0-0')!.name).toBe(
      'n'.repeat(MAX_NODE_NAME_LENGTH),
    );
    await doc.destroy();
  });

  it('lands visible where a canvas keeps it off screen, aligned to a moved frame', async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id);
    const [frame] = job.placeholderIds();
    await job.place(ir(), slices());
    await job.write(slices());
    expect(graph.getNode('page')!.components.appearance.visible).toBe(true);
    await doc.atomic('Move', () =>
      graph.updateComponent(frame!, 'transform', { x: 300, y: 20 }),
    );
    job.align();
    expect(graph.getNode('page')!.components.transform).toMatchObject({
      x: 300,
      y: 20,
    });
    job.reveal();
    expect(graph.getNode(frame!)).toBeUndefined();
    await doc.undo.undoAsync();
    expect(graph.getAllNodes().size).toBe(0);
    await doc.destroy();
  });

  it('hides what it wrote, and the rest as it writes, once no canvas keeps it off screen', async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id);
    await job.place(ir(), slices());
    let turns = 0;
    const shownRoots: string[] = [];
    await job.write(
      slices(() => {
        if (++turns === 3) job.hide();
        if (turns < 3) return;
        for (const id of ['page', 'set'])
          if (graph.getNode(id)?.components.appearance.visible)
            shownRoots.push(id);
      }),
    );
    expect(shownRoots).toEqual([]);
    expect(graph.getNode('page')!.components.appearance.visible).toBe(false);
    expect(graph.getNode('set')!.components.appearance.visible).toBe(false);
    job.reveal();
    expect(graph.getNode('page')!.components.appearance.visible).toBe(true);
    expect(graph.getNode('set')!.components.appearance.visible).toBe(true);
    expect(doc.undo.history.undoDepth).toBe(1);
    await doc.destroy();
  });

  it.each([true, false])(
    'shows the peer a frame immediately and holds hidden or visible content until reveal (hidden: %s)',
    async (hidden) => {
      const { doc, page, graph } = await open();
      try {
        // The Yjs sender's hold; a compact document batches on its own.
        if (doc.backend !== 'yjs') return;
        const workspaceId = crypto.randomUUID();
        const initial = Y.encodeStateAsUpdate(doc.ydoc);
        const peer = hidden
          ? await WorkspaceTesting.openFromUpdate({ workspaceId }, initial)
          : await WorkspaceTesting.open({ workspaceId });
        const held: Uint8Array[] = [];
        const send = (update: Uint8Array, origin: unknown) => {
          if (origin === 'remote') return;
          if (doc.outboundHeld) held.push(update);
          else Y.applyUpdate(peer.ydoc, update, 'remote');
        };
        doc.ydoc.on('update', send);
        const stopRelease = doc.onOutboundRelease(() => {
          for (const update of held.splice(0)) {
            Y.applyUpdate(peer.ydoc, update, 'remote');
          }
        });
        try {
          if (!hidden) Y.applyUpdate(peer.ydoc, initial);
          const peerGraph = () => peer.getPage(page.id)!.sceneGraph;
          const job = await begin(doc, page.id);
          const [frame] = job.placeholderIds();
          expect(doc.outboundHeld).toBe(false);
          expect(peerGraph().getNode(frame!)).toBeDefined();
          await job.place(ir(), slices());
          expect(doc.outboundHeld).toBe(false);
          await job.write(slices(), { hidden });
          expect(doc.outboundHeld).toBe(true);
          expect(peerGraph().getNode('page')).toBeUndefined();
          expect(peerGraph().getNode('rect-0-0')).toBeUndefined();

          job.reveal();
          expect(doc.outboundHeld).toBe(false);
          expect(peerGraph().getNode(frame!)).toBeUndefined();
          expect(
            peerGraph().getNode('page')!.components.appearance.visible,
          ).toBe(true);
          expect(peerGraph().getNode('rect-0-0')).toBeDefined();
          expect(graph.getNode('page')).toBeDefined();
        } finally {
          stopRelease();
          doc.ydoc.off('update', send);
          await peer.destroy();
        }
      } finally {
        await doc.destroy();
      }
    },
  );

  it.each(['cancel', 'reveal'] as const)(
    'releases its hold and settles its step when %s cannot write',
    async (end) => {
      const { doc, page, graph } = await open();
      const job = await begin(doc, page.id);
      await place(job, slices());
      if (doc.backend === 'yjs') expect(doc.outboundHeld).toBe(true);
      const removeGuard = doc.installLocalMutationGuard(() => {
        throw new Error('paused');
      });
      expect(() => job[end]()).toThrow('paused');
      removeGuard();
      expect(doc.outboundHeld).toBe(false);
      // Ended: a later call neither writes nor throws.
      expect(job.reveal()).toBeNull();
      expect(() => job.cancel()).not.toThrow();
      // The content landed as the import's one step; the frames it could
      // not remove stay as ordinary frames.
      await doc.undo.undoAsync();
      expect([...graph.getAllNodes().keys()].sort()).toEqual(
        [...job.placeholderIds()].sort(),
      );
      await doc.destroy();
    },
  );

  it('takes no hold for a write after it ended', async () => {
    const { doc, page } = await open();
    const job = await begin(doc, page.id);
    await job.place(ir(), slices());
    job.cancel();
    await expect(job.write(slices())).rejects.toBeInstanceOf(
      PlaceholderImportAbandoned,
    );
    expect(doc.outboundHeld).toBe(false);
    await doc.destroy();
  });

  it('stops with PlaceholderImportAbandoned once cancelled mid-place or mid-write', async () => {
    for (const phase of ['place', 'write'] as const) {
      const { doc, page, graph } = await open();
      const job = await begin(doc, page.id);
      let writing = false;
      let turnsAfterCancel = 0;
      let cancelled = false;
      const each = slices(() => {
        if (cancelled) ++turnsAfterCancel;
        else if (phase === 'place' || writing) {
          cancelled = true;
          job.cancel();
        }
      });
      const run = (async () => {
        await job.place(ir(), each);
        writing = true;
        await job.write(each, { hidden: true });
      })();
      await expect(run).rejects.toBeInstanceOf(PlaceholderImportAbandoned);
      expect(job.abandoned()).toBe(true);
      expect(turnsAfterCancel).toBe(0);
      expect(graph.getAllNodes().size).toBe(0);
      expect(doc.outboundHeld).toBe(false);
      await doc.destroy();
    }
  });

  it('is abandoned when the user deletes the frame, and cleans up', async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id);
    const [frame] = job.placeholderIds();
    await expect(
      place(
        job,
        slices(() =>
          doc.atomic('Delete', () => graph.removeNode(frame!)).then(() => {}),
        ),
      ),
    ).rejects.toBeInstanceOf(PlaceholderImportAbandoned);
    expect(job.abandoned()).toBe(true);
    job.cancel();
    expect(graph.getAllNodes().size).toBe(0);
    // Undo never brings the empty frame back: nothing of it is in history.
    expect(doc.undo.history.undoDepth).toBe(0);
    await doc.undo.undoAsync();
    expect(graph.getAllNodes().size).toBe(0);
    expect(doc.undo.history.redoDepth).toBe(0);
    await doc.destroy();
  });

  it('keeps running through undo and redo of earlier actions while it loads', async () => {
    const { doc, page, graph } = await open();
    const earlier = createNode('rect', {
      transform: { x: -200, y: 0, width: 20, height: 20 },
    });
    await doc.atomic('Add', () => graph.addNode(earlier, null));
    const job = await begin(doc, page.id);
    const [frame] = job.placeholderIds();
    expect(doc.undo.peekUndoLabel()).toBe('Add');
    let turn = 0;
    const stacks: string[] = [];
    const note = () =>
      stacks.push(
        `${doc.undo.peekUndoLabel() ?? '-'}/${doc.undo.peekRedoLabel() ?? '-'}`,
      );
    await place(
      job,
      slices(async () => {
        turn += 1;
        if (turn === 3) {
          // Cmd+Z undoes the user's own action, not the import.
          await doc.undo.undoAsync();
          expect(graph.getNode(earlier.id)).toBeUndefined();
          expect(graph.getNode(frame!)).toBeDefined();
        }
        if (turn >= 3) note();
        if (turn === 40) {
          await doc.undo.redoAsync();
          note();
        }
      }),
    );
    // Nothing about the import reached either stack while it loaded.
    expect(stacks.slice(0, 2)).toEqual(['-/Add', '-/Add']);
    expect(stacks.at(-1)).toBe('Add/-');
    expect(job.abandoned()).toBe(false);
    job.reveal();
    expect(graph.getNode(earlier.id)).toBeDefined();
    expect(doc.undo.history.undoEntries().map((e) => e.label)).toEqual([
      'Add',
      'Import web page',
    ]);
    await doc.undo.undoAsync();
    expect([...graph.getAllNodes().keys()]).toEqual([earlier.id]);
    await doc.undo.redoAsync();
    expect(graph.getNode('page')!.components.appearance.visible).toBe(true);
    expect(graph.getNode(frame!)).toBeUndefined();
    await doc.destroy();
  });

  it('completes when more edits than history keeps land meanwhile', async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id);
    let edited = false;
    await place(
      job,
      slices(async () => {
        if (edited) return;
        edited = true;
        // Enough actions to push the import out of history.
        for (let index = 0; index <= 100; index += 1)
          await doc.atomic('Add', () =>
            graph.addNode(createNode('rect', {}), null),
          );
      }),
    );
    expect(job.abandoned()).toBe(false);
    expect([...job.reveal()!.values()].sort()).toEqual(['page', 'set']);
    expect(graph.getNode('page')!.components.appearance.visible).toBe(true);
    await doc.destroy();
  });

  it('registers its images in slices, all before any content lands', async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id);
    const assets = new Map(
      Array.from({ length: 5 }, (_, i) => {
        const bytes = new Uint8Array([i, i + 1, i + 2]);
        return [computeImageHash(bytes), bytes] as const;
      }),
    );
    const seen: number[] = [];
    await job.place(
      { ...ir(), assets },
      slices(() => {
        seen.push([...assets.keys()].filter((k) => doc.hasImage(k)).length);
      }),
    );
    // Budget 0: after validation's turns, one image per slice.
    expect(seen.filter((n) => n > 0).slice(0, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(job.contentRootIds()).toHaveLength(2);
    expect(graph.getNode('page')).toBeUndefined();
    for (const [key, bytes] of assets)
      expect([...doc.getImage(key)!]).toEqual([...bytes]);
    job.cancel();
    await doc.destroy();
  });

  it.each(['cancel', 'first frame deleted'] as const)(
    'never takes what the user dropped into a frame with it (%s)',
    async (end) => {
      const { doc, page, graph } = await open();
      const job = await begin(doc, page.id);
      await place(job, slices());
      const [first, second] = job.placeholderIds();
      const note = createNode('rect', {
        transform: { x: 10, y: 10, width: 20, height: 20 },
      });
      await doc.atomic('Add', () => graph.addNode(note, second!));
      const at = graph.getNode(second!)!.components.transform;
      if (end === 'cancel') job.cancel();
      else {
        await doc.atomic('Delete', () => graph.removeNode(first!));
        expect(job.reveal()).toBeNull();
      }
      expect(graph.getNode(second!)).toBeUndefined();
      expect(graph.getNode(note.id)!.parentId).toBeNull();
      expect(graph.getNode(note.id)!.components.transform).toMatchObject({
        x: at.x + 10,
        y: at.y + 10,
      });
      await doc.destroy();
    },
  );

  it('holds no user content while it loads: a drop moves out, and undo never orphans it', async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id);
    await place(job, slices());
    const [first] = job.placeholderIds();
    const note = createNode('rect', {
      transform: { x: 150, y: 160, width: 20, height: 20 },
    });
    await doc.atomic('Add', () => graph.addNode(note, null));
    await doc.atomic('Move into', () =>
      moveNodePreservingWorldPosition(graph, note.id, first!),
    );
    await Promise.resolve();
    // Out again, where it was dropped.
    expect(graph.getNode(note.id)!.parentId).toBeNull();
    expect(graph.getNode(note.id)!.components.transform).toMatchObject({
      x: 150,
      y: 160,
    });
    // Deleting the frame now takes nothing of the user's.
    await doc.atomic('Delete', () => graph.removeNode(first!));
    expect(graph.getNode(note.id)).toBeDefined();
    expect(job.reveal()).toBeNull();
    // However far back undo goes, the note is never left under a frame
    // that is gone.
    while (doc.undo.history.undoDepth > 0) {
      await doc.undo.undoAsync();
      const node = graph.getNode(note.id);
      if (node) {
        expect(node.parentId).toBeNull();
        expect(node.components.transform).toMatchObject({ x: 150, y: 160 });
      }
    }
    expect(graph.getNode(first!)).toBeUndefined();
    await doc.destroy();
  });

  it.each(['drop', 'draw'] as const)(
    'undoes a %s into a loading frame, never the action before it',
    async (how) => {
      const { doc, page, graph } = await open();
      const job = await begin(doc, page.id);
      await place(job, slices());
      const [first] = job.placeholderIds();
      const note = createNode('rect', {
        transform: { x: 150, y: 160, width: 20, height: 20 },
      });
      if (how === 'drop')
        await doc.atomic('Add', () => graph.addNode(note, null));
      const other = createNode('rect', {
        transform: { x: -400, y: 0, width: 20, height: 20 },
      });
      await doc.atomic('Other', () => graph.addNode(other, null));
      const roots = [...graph.getChildIds(null)];
      await doc.atomic(how === 'drop' ? 'Move into' : 'Draw', () => {
        if (how === 'drop')
          moveNodePreservingWorldPosition(graph, note.id, first!);
        else graph.addNode(note, first!);
      });
      await Promise.resolve();
      expect(graph.getNode(note.id)!.parentId).toBeNull();

      await doc.undo.undoAsync();
      // The drop or the drawing is what goes back; the action before stays.
      expect(graph.getNode(other.id)).toBeDefined();
      if (how === 'drop') {
        expect([...graph.getChildIds(null)]).toEqual(roots);
        expect(graph.getNode(note.id)!.components.transform).toMatchObject({
          x: 150,
          y: 160,
        });
      } else expect(graph.getNode(note.id)).toBeUndefined();
      await doc.undo.redoAsync();
      expect(graph.getNode(note.id)!.parentId).toBeNull();
      expect(graph.getNode(other.id)).toBeDefined();
      await doc.destroy();
    },
  );

  it.each([false, true])(
    'never brings back content the user deleted while it loaded (with another node: %s)',
    async (withOther) => {
      const { doc, page, graph } = await open();
      const job = await begin(doc, page.id);
      const own = createNode('rect', {
        transform: { x: -300, y: 0, width: 20, height: 20 },
      });
      await doc.atomic('Add', () => graph.addNode(own, null));
      await place(job, slices());
      // From the layers panel: the second root, still hidden.
      await doc.atomic('Delete', () => {
        graph.removeNode('set');
        if (withOther) graph.removeNode(own.id);
      });
      expect([...job.reveal()!.values()]).toEqual(['page']);
      while (doc.undo.history.undoDepth > 0) {
        await doc.undo.undoAsync();
        expect(graph.getNode('set')).toBeUndefined();
      }
      // The user's own node comes back with its action.
      expect(graph.getNode(own.id)).toBeUndefined();
      await doc.undo.redoAsync();
      expect(graph.getNode(own.id)).toBeDefined();
      await doc.destroy();
    },
  );

  it('keeps what the user dropped into the frame', async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id);
    const [frame] = job.placeholderIds();
    await place(job, slices());
    const note = createNode('rect', {
      transform: { x: 10, y: 10, width: 20, height: 20 },
    });
    await doc.atomic('Add', () => graph.addNode(note, frame!));
    job.reveal();
    expect(graph.getNode(note.id)!.parentId).toBeNull();
    expect(graph.getNode(note.id)!.components.transform).toMatchObject({
      x: 110,
      y: 110,
    });
    await doc.destroy();
  });

  it("places further roots beside the first frame's place on the canvas when it sits in a container", async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id);
    const [frame] = job.placeholderIds();
    const box = createNode('frame', {
      transform: { x: 300, y: 200, width: 800, height: 600 },
    });
    await doc.atomic('Move into box', () => {
      graph.addNode(box, null);
      graph.moveNode(frame!, box.id);
      graph.updateComponent(frame!, 'transform', { x: 10, y: 20 });
    });
    await place(job, slices());
    const second = job.placeholderIds()[1]!;
    expect(graph.getNode(second)!.parentId).toBeNull();
    expect(graph.getNode(second)!.components.transform).toMatchObject({
      x: 310 + 2040 - 500,
      y: 220,
    });
    job.reveal();
    expect(graph.getNode('set')!.components.transform).toMatchObject({
      x: 310 + 2040 - 500,
      y: 220,
    });
    await doc.destroy();
  });

  it("lands at its frame's place on the canvas when the frame's container refuses it", async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id);
    const [frame] = job.placeholderIds();
    const section = createNode('section', {
      transform: { x: 0, y: 0, width: 400, height: 300 },
    });
    section.id = 'section';
    await job.place(
      {
        pages: [
          {
            meta: { name: 'Imported' },
            nodes: [section],
            rootIds: ['section'],
            imageNodeAssets: new Map(),
          },
        ],
        assets: new Map(),
        warnings: [],
      },
      slices(),
    );
    await job.write(slices(), { hidden: true });
    const box = createNode('frame', {
      transform: { x: 300, y: 200, width: 800, height: 600 },
    });
    await doc.atomic('Move into box', () => {
      graph.addNode(box, null);
      graph.moveNode(frame!, box.id);
      graph.updateComponent(frame!, 'transform', { x: 10, y: 20 });
    });
    job.reveal();
    // A frame refuses a section, so it stays on the page, where its frame was.
    const landed = graph.getNode('section')!;
    expect(landed.parentId).toBeNull();
    expect(landed.components.transform).toMatchObject({ x: 310, y: 220 });
    await doc.destroy();
  });

  it("lands at its frame's place in the page's stacking order", async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id);
    const [frame] = job.placeholderIds();
    const over = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50 },
    });
    const under = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50 },
    });
    // The user draws one shape over the frame and sends the frame above another.
    await doc.atomic('Draw', () => {
      graph.addNode(under, null, 0);
      graph.addNode(over, null);
    });
    await place(job, slices());
    await doc.atomic('Bring forward', () => graph.moveNode(frame!, null, 1));
    job.reveal();
    const order = graph.getChildIds(null);
    expect(order.indexOf(under.id)).toBeLessThan(order.indexOf('page'));
    expect(order.indexOf('page')).toBeLessThan(order.indexOf(over.id));
    await doc.destroy();
  });

  it('removes its frame from the page it was moved to', async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id);
    const [frame] = job.placeholderIds();
    const other = doc.getPage(doc.addPage('Other'))!;
    // A cross-page move, as an agent patch writes it: built there, removed here.
    await doc.atomic('Move to page', () => {
      other.sceneGraph.addNode({ ...graph.getNode(frame!)! }, null);
      graph.removeNode(frame!);
    });
    expect(job.abandoned()).toBe(true);
    job.cancel();
    expect(other.sceneGraph.getNode(frame!)).toBeUndefined();
    expect(graph.getAllNodes().size).toBe(0);
    await doc.destroy();
  });

  it('takes the content back when showing it fails, never landing it hidden', async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id);
    await place(job, slices());
    const failure = new Error('cannot show');
    graph.updateComponent = () => {
      throw failure;
    };
    expect(() => job.reveal()).toThrow(failure);
    expect(job.abandoned()).toBe(true);
    expect(graph.getAllNodes().size).toBe(0);
    expect(doc.undo.history.undoDepth).toBe(0);
    expect(doc.outboundHeld).toBe(false);
    await doc.destroy();
  });

  const width = { kind: 'transform', field: 'width' } as const;
  const program: ProgramDefinition = {
    id: 'shader-1',
    name: 'Shader',
    role: 'fill',
    source: 'half4 main(float2 p) { return half4(1); }',
    inputs: [],
  };
  const shared = (): SourceImportIR => ({
    ...ir(),
    programs: [program],
    tokens: {
      set: 'Paper',
      tokens: [{ path: 'card', type: 'sizing', source: '80px' }],
      bindings: [{ nodeId: 'rect-0-0', target: width, path: 'card' }],
    },
  });

  it('brings shaders and tokens with the content, all one undo step', async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id);
    await job.place(shared(), slices());
    await job.write(slices(), { hidden: true });
    job.reveal();
    const isThere = () => ({
      node: graph.getNode('rect-0-0')?.components.valueSources?.sources,
      sets: [...doc.tokenStore.getSets().values()].map(({ name }) => name),
      program: doc.programs.has('shader-1'),
    });
    const all = {
      node: { 'transform:width': { source: '{card}' } },
      sets: ['Paper'],
      program: true,
    };
    expect(isThere()).toEqual(all);
    doc.undo.undo();
    expect(isThere()).toEqual({ node: undefined, sets: [], program: false });
    doc.undo.redo();
    expect(isThere()).toEqual(all);
    expect(doc.undo.undoStackLength).toBe(1);
    await doc.destroy();
  });

  it('puts the middle of all its roots where the middle of its frame was', async () => {
    const { doc, page, graph } = await open();
    const job = await beginPlaceholderImport(doc, {
      label: 'Paste design',
      pageId: page.id,
      frame: { x: 100, y: 100, width: 400, height: 300, name: 'Design' },
      centered: true,
    });
    await place(job, slices());
    job.reveal();
    const box = (id: string) => graph.getNode(id)!.components.transform;
    // 1440 wide and a second root 1540 to its right, 400 wide: 1940 in all.
    expect(box('page')).toMatchObject({ x: 300 - 970, y: 250 - 1000 });
    expect(box('set')).toMatchObject({ x: 300 - 970 + 1540, y: 250 - 1000 });
    await doc.destroy();
  });

  it('names and sizes its frame around the same middle, but for what the user changed', async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id);
    const [id] = job.placeholderIds();
    const frame = () => graph.getNode(id!)!;
    job.describe({ name: 'Card', width: 400, height: 300 });
    expect(frame().name).toBe('Card');
    expect(frame().components.transform).toMatchObject({
      x: 620,
      y: 400,
      width: 400,
      height: 300,
    });
    await doc.atomic('Rename', () => graph.updateNode(id!, { name: 'Mine' }));
    job.describe({ name: 'Other', width: 200, height: 100 });
    expect(frame().name).toBe('Mine');
    await doc.atomic('Resize', () =>
      graph.updateComponent(id!, 'transform', { width: 640 }),
    );
    job.describe({ name: 'Other', width: 50, height: 50 });
    expect(frame().components.transform).toMatchObject({
      width: 640,
      height: 100,
    });
    // The name the user gave it goes on to the content.
    await place(job, slices());
    expect(frame().name).toBe('Mine');
    // Nothing more once the content is known, or it is over.
    job.describe({ name: 'Late', width: 1, height: 1 });
    expect(frame().components.transform.height).toBe(2000);
    job.reveal();
    expect(graph.getNode('page')!.name).toBe('Mine');
    job.describe({ name: 'Late', width: 1, height: 1 });
    doc.undo.undo();
    expect(graph.getAllNodes().size).toBe(0);
    await doc.destroy();
  });

  /** The same design pasted again: nodes of its own, and one token more. */
  const again = (): SourceImportIR => {
    const own = shared();
    const renamed = (id: string) => `second-${id}`;
    const [irPage] = own.pages;
    return {
      ...own,
      pages: [
        {
          ...irPage!,
          rootIds: irPage!.rootIds.map(renamed),
          nodes: irPage!.nodes.map((node) => ({
            ...node,
            id: renamed(node.id),
            parentId: node.parentId && renamed(node.parentId),
          })),
        },
      ],
      tokens: {
        set: 'Paper',
        tokens: [
          ...own.tokens!.tokens,
          { path: 'gap', type: 'sizing', source: '8px' },
        ],
        bindings: own.tokens!.bindings.map((binding) => ({
          ...binding,
          nodeId: renamed(binding.nodeId),
        })),
      },
    };
  };

  it.each([
    ['landed and undone with it', 'reveal', ['card']],
    ['taken away', 'cancel', []],
  ] as const)(
    'brings a shader and tokens after an import that shares them has %s',
    async (_name, end, left) => {
      const { doc, page, graph } = await open();
      const first = await begin(doc, page.id);
      await first.place(shared(), slices());
      await first.write(slices(), { hidden: true });
      const second = await begin(doc, page.id);
      let isPlaced = false;
      const placed = second.place(again(), slices()).then(() => {
        isPlaced = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(isPlaced).toBe(false);
      first[end]();
      await placed;
      await second.write(slices(), { hidden: true });
      second.reveal();
      const paths = () =>
        [...doc.tokenStore.getSets().values()].flatMap(({ tokens }) =>
          [...tokens.values()].map(({ path }) => path).sort(),
        );
      expect(paths()).toEqual(['card', 'gap']);
      expect(doc.programs.has('shader-1')).toBe(true);
      expect(
        graph.getNode('second-rect-0-0')!.components.valueSources?.sources,
      ).toEqual({ 'transform:width': { source: '{card}' } });
      doc.undo.undo();
      expect(paths()).toEqual(left);
      expect(doc.programs.has('shader-1')).toBe(left.length > 0);
      await doc.destroy();
    },
  );

  it('gives up waiting for another import once it is taken away itself', async () => {
    const { doc, page } = await open();
    const first = await begin(doc, page.id);
    await first.place(shared(), slices());
    const second = await begin(doc, page.id);
    const placed = expect(
      second.place(again(), slices()),
    ).rejects.toBeInstanceOf(PlaceholderImportAbandoned);
    await new Promise((resolve) => setTimeout(resolve, 20));
    second.cancel();
    first.cancel();
    await placed;
    expect(doc.tokenStore.getSets().size).toBe(0);
    await doc.destroy();
  });

  it('turns its tokens on in every Token Theme, so the next import uses them', async () => {
    const { doc, page, graph } = await open();
    for (const id of ['light', 'dark'])
      doc.tokenStore.addTokenTheme({
        id,
        name: id,
        groupId: 'mode',
        sets: [],
      });
    doc.tokenStore.addTokenThemeGroup({
      id: 'mode',
      name: 'Mode',
      themeIds: ['light', 'dark'],
    });
    doc.tokenStore.setActiveTokenTheme('mode', 'light');
    const listed = () =>
      [...doc.tokenStore.getTokenThemes().values()].map(({ sets }) =>
        sets.map(({ status }) => status),
      );
    for (const [ir, id] of [
      [shared(), 'rect-0-0'],
      [again(), 'second-rect-0-0'],
    ] as const) {
      const job = await begin(doc, page.id);
      await job.place(ir, slices());
      await job.write(slices(), { hidden: true });
      job.reveal();
      expect(graph.getNode(id)!.components.valueSources?.sources).toEqual({
        'transform:width': { source: '{card}' },
      });
    }
    expect(doc.tokenStore.getSets().size).toBe(1);
    expect(listed()).toEqual([['enabled'], ['enabled']]);
    doc.undo.undo();
    doc.undo.undo();
    expect(listed()).toEqual([[], []]);
    await doc.destroy();
  });

  it('leaves no shader or token of an import taken away', async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id);
    await job.place(shared(), slices());
    await job.write(slices(), { hidden: true });
    job.cancel();
    expect(graph.getNode('page')).toBeUndefined();
    expect(doc.tokenStore.getSets().size).toBe(0);
    expect(doc.programs.has('shader-1')).toBe(false);
    expect(doc.undo.undoStackLength).toBe(0);
    await doc.destroy();
  });
});

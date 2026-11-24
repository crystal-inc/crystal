import { describe, expect, it } from 'vitest';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import type { SourceImportIR } from '@repo/engine/import';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  beginPlaceholderImport,
  PlaceholderImportAbandoned,
} from '../../src/import/placeholderImport';
import type { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import type { Fill, ProgramDefinition } from '@repo/paint';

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

const SKELETON: ProgramDefinition = {
  id: 'skeleton-test',
  name: 'Skeleton',
  role: 'fill',
  source: 'half4 main(float2 p) { return half4(0.9, 0.9, 0.9, 1); }',
  inputs: [],
};
const skeletonFill = (role: 'page' | 'companion'): Fill => ({
  paint: {
    type: 'program',
    programId: SKELETON.id,
    inputs: { role: role === 'page' ? 0 : 1 },
  },
  opacity: 1,
  visible: true,
});

const begin = (doc: WorkspaceDoc, pageId: string, skeleton = false) =>
  beginPlaceholderImport(doc, {
    label: 'Import web page',
    pageId,
    frame: { x: 100, y: 100, width: 1440, height: 900, name: 'example.com' },
    ...(skeleton
      ? { appearance: { programs: [SKELETON], fill: skeletonFill } }
      : {}),
  });

const paints = (doc: WorkspaceDoc, id: string) =>
  doc
    .getPages()[0]!
    .sceneGraph.getNode(id)
    ?.components.fills?.fills.map((fill) => fill.paint);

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
        // The user moves the frame mid-write; the edit is not held back.
        if (++turns !== 4) return;
        await doc.atomic('Move', () =>
          graph.updateComponent(frame!, 'transform', { x: 700, y: 40 }),
        );
      }),
    );
    // Content is in the document, hidden; both placeholders are shown.
    expect(graph.getNode('page')!.components.appearance.visible).toBe(false);
    expect(graph.getNode('set')!.components.appearance.visible).toBe(false);
    expect(job.placeholderIds()).toHaveLength(2);
    expect(graph.getNode(frame!)!.components.transform.height).toBe(900);

    const shown = job.reveal()!;
    expect([...shown.values()].sort()).toEqual(['page', 'set']);
    expect(job.placeholderIds().every((id) => !graph.getNode(id))).toBe(true);
    const pageRoot = graph.getNode('page')!;
    expect(pageRoot.components.appearance.visible).toBe(true);
    expect(pageRoot.components.transform).toMatchObject({ x: 700, y: 40 });
    // It keeps the name its frame showed.
    expect(pageRoot.name).toBe('example.com');
    // The second root kept its own place, beside where the page started.
    expect(graph.getNode('set')!.components.transform).toMatchObject({
      x: 100 + 2040 - 500,
      y: 100,
    });

    // One step takes the import back; the move before it has nothing left.
    await doc.undo.undoAsync();
    expect(graph.getAllNodes().size).toBe(0);
    await doc.undo.redoAsync();
    expect(graph.getNode('page')!.components.appearance.visible).toBe(true);
    expect(graph.getNode(frame!)).toBeUndefined();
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
    await doc.undo.undoAsync();
    expect(graph.getAllNodes().size).toBe(0);
    await doc.destroy();
  });

  it('holds peers back only from the first content write to the reveal', async () => {
    const { doc, page } = await open();
    // The Yjs sender's hold; a compact document batches on its own.
    if (doc.backend !== 'yjs') return doc.destroy();
    const job = await begin(doc, page.id);
    // While the page is captured, edits go out as usual.
    expect(doc.outboundHeld).toBe(false);
    await job.place(ir(), slices());
    expect(doc.outboundHeld).toBe(false);
    await job.write(slices());
    expect(doc.outboundHeld).toBe(true);
    job.reveal();
    expect(doc.outboundHeld).toBe(false);
    await doc.destroy();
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
    // Undoing the delete brings back the empty frame, not a half import.
    await doc.undo.undoAsync();
    expect([...graph.getAllNodes().keys()]).toEqual([frame]);
    await doc.destroy();
  });

  it('is abandoned when undone mid-import; redo brings back only the frame', async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id);
    const [frame] = job.placeholderIds();
    let undone = false;
    await expect(
      place(
        job,
        slices(async () => {
          if (undone) return;
          undone = true;
          await doc.undo.undoAsync();
        }),
      ),
    ).rejects.toBeInstanceOf(PlaceholderImportAbandoned);
    job.cancel();
    expect(graph.getAllNodes().size).toBe(0);
    await doc.undo.redoAsync();
    expect([...graph.getAllNodes().keys()]).toEqual([frame]);
    await doc.destroy();
  });

  it('shows its frames with the given look while it lands, and takes the look away with them', async () => {
    const { doc, page, graph } = await open();
    const job = await begin(doc, page.id, true);
    const [frame] = job.placeholderIds();
    expect(doc.programs.get(SKELETON.id)).toBeDefined();
    expect(paints(doc, frame!)).toEqual([skeletonFill('page').paint]);
    await place(job, slices());
    const [, companion] = job.placeholderIds();
    expect(paints(doc, companion!)).toEqual([skeletonFill('companion').paint]);

    job.reveal();
    expect(doc.programs.get(SKELETON.id)).toBeUndefined();
    // The content keeps its own fills.
    expect(paints(doc, 'page')![0]!.type).not.toBe('program');
    await doc.undo.undoAsync();
    expect(graph.getAllNodes().size).toBe(0);
    expect(doc.programs.get(SKELETON.id)).toBeUndefined();
    await doc.destroy();
  });

  it('takes the look away when cancelled, or when undone mid-import', async () => {
    const { doc, page, graph } = await open();
    const cancelled = await begin(doc, page.id, true);
    cancelled.cancel();
    expect(doc.programs.get(SKELETON.id)).toBeUndefined();
    expect(graph.getAllNodes().size).toBe(0);

    const job = await begin(doc, page.id, true);
    const [frame] = job.placeholderIds();
    let undone = false;
    await expect(
      place(
        job,
        slices(async () => {
          if (undone) return;
          undone = true;
          await doc.undo.undoAsync();
        }),
      ),
    ).rejects.toBeInstanceOf(PlaceholderImportAbandoned);
    job.cancel();
    expect(doc.programs.get(SKELETON.id)).toBeUndefined();
    await doc.undo.redoAsync();
    // Known limit: history restores the frame as it was when removed, so a
    // redo brings it back with the look whose program is gone (drawing nothing).
    expect([...graph.getAllNodes().keys()]).toEqual([frame]);
    expect(doc.programs.get(SKELETON.id)).toBeUndefined();
    await doc.destroy();
  });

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
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { CanvasEngineResetPort } from '@/features/editor/core/engine/currentCanvasEngine';
import {
  HISTORY_PREVIEW_MIN_MOVED,
  runCanvasHistory,
} from '@/features/editor/core/operations/runCanvasHistory';

const graph = (doc: WorkspaceDoc) => doc.getPages()[0]!.sceneGraph;
const x = (doc: WorkspaceDoc, id = 'n0') =>
  graph(doc).getNode(id)!.components.transform.x;
const ids = (count: number) =>
  Array.from({ length: count }, (_, index) => `n${index}`);

async function moved(count: number): Promise<WorkspaceDoc> {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const nodes = ids(count);
  await doc.atomic('Add', () =>
    graph(doc).batchUpdate(() => {
      for (const id of nodes)
        graph(doc).addNode({ ...createTestNode('rect'), id });
      for (const id of nodes)
        graph(doc).updateComponent(id, 'transform', { x: 10 });
    }),
  );
  await doc.atomic('Move', () =>
    graph(doc).batchUpdate(() => {
      for (const id of nodes)
        graph(doc).updateComponent(id, 'transform', { x: 110 });
    }),
  );
  return doc;
}

function canvas(doc: WorkspaceDoc) {
  const log: string[] = [];
  const at = (event: string) => log.push(`${event} @${x(doc)}`);
  const show = vi.fn(async () => {
    at('shown');
    return () => {
      at('released');
    };
  });
  const engine: CanvasEngineResetPort = {
    id: 'canvas',
    beginReset: async () => {
      at('frozen');
    },
    endReset: () => {
      at('open');
    },
    resync: vi.fn(),
    settleApplied: async () => true,
    pendingMovePreview: { show },
  };
  return { engine, show, log };
}

describe('runCanvasHistory', () => {
  let doc: WorkspaceDoc;
  beforeEach(async () => {
    doc = await moved(HISTORY_PREVIEW_MIN_MOVED);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await doc.destroy();
  });

  it('shows where a large move lands, writes it once, then lets go', async () => {
    const { engine, show, log } = canvas(doc);
    const undone = vi.fn();
    doc.undo.on('stack-item-popped', undone);

    await runCanvasHistory({ document: doc, engine, action: 'undo' });
    expect(log).toEqual([
      'frozen @110',
      'shown @110',
      'released @10',
      'open @10',
    ]);
    expect(show).toHaveBeenLastCalledWith(
      new Map(ids(HISTORY_PREVIEW_MIN_MOVED).map((id) => [id, { x: 10 }])),
    );
    expect(undone).toHaveBeenCalledTimes(1);

    log.length = 0;
    await runCanvasHistory({ document: doc, engine, action: 'redo' });
    expect(log).toEqual([
      'frozen @10',
      'shown @10',
      'released @110',
      'open @110',
    ]);
  });

  it('writes a small move straight away', async () => {
    const small = await moved(HISTORY_PREVIEW_MIN_MOVED - 1);
    const { engine, show } = canvas(small);
    await runCanvasHistory({ document: small, engine, action: 'undo' });
    expect(show).not.toHaveBeenCalled();
    expect(x(small)).toBe(10);
    await small.destroy();
  });

  it('undoes all the same when the canvas cannot show it', async () => {
    const { engine, show } = canvas(doc);
    show.mockResolvedValueOnce(null as never);
    await runCanvasHistory({ document: doc, engine, action: 'undo' });
    expect(x(doc)).toBe(10);

    const reported = vi.spyOn(console, 'error').mockReturnValue(undefined);
    show.mockRejectedValueOnce(new Error('no frame'));
    await runCanvasHistory({ document: doc, engine, action: 'redo' });
    expect(x(doc)).toBe(110);
    expect(reported).toHaveBeenCalledTimes(1);

    await runCanvasHistory({ document: doc, engine: null, action: 'undo' });
    expect(x(doc)).toBe(10);
  });

  it('drops the preview and opens the canvas when the write fails', async () => {
    const { engine, log } = canvas(doc);
    vi.spyOn(doc.undo, 'undoAsync').mockRejectedValueOnce(new Error('denied'));
    await expect(
      runCanvasHistory({ document: doc, engine, action: 'undo' }),
    ).rejects.toThrow('denied');
    expect(log.slice(-2)).toEqual(['released @110', 'open @110']);
  });

  it('writes nothing once the document closed while the preview was drawn', async () => {
    const { engine, show, log } = canvas(doc);
    const closing = new AbortController();
    const draw = show.getMockImplementation()!;
    show.mockImplementationOnce(async () => {
      closing.abort();
      return draw();
    });
    await runCanvasHistory({
      document: doc,
      engine,
      action: 'undo',
      signal: closing.signal,
    });
    expect(log.slice(-2)).toEqual(['released @110', 'open @110']);
    expect(x(doc)).toBe(110);
  });
});

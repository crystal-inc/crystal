import { describe, it, expect, beforeEach } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { WorkspaceSurface } from '@repo/workspace/surface';
import { createNode } from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createSceneReads } from '@/features/workspace-surface/reads/scene';
import { createSelectionReads } from '@/features/workspace-surface/reads/selection';
import * as actions from '@/features/editor/core/operations';
import { openPlugin } from '@/features/plugin-host/core/openPlugin';
import type { FigmaSessionLike } from '@glaze/universal-plugin/session';

/** A push-driven AsyncIterable per event stream (only selectionChanged is exercised). */
function pushable<T>() {
  const waiters: Array<(r: IteratorResult<T>) => void> = [];
  const queue: T[] = [];
  let done = false;
  const finish = (): void => {
    done = true;
    while (waiters.length) waiters.shift()!({ value: undefined as never, done: true });
  };
  return {
    push(v: T): void {
      const w = waiters.shift();
      if (w) w({ value: v, done: false });
      else queue.push(v);
    },
    iterable(signal?: AbortSignal): AsyncIterable<T> {
      return {
        [Symbol.asyncIterator](): AsyncIterator<T> {
          if (signal) signal.addEventListener('abort', finish, { once: true });
          return {
            next: () =>
              queue.length
                ? Promise.resolve({ value: queue.shift()!, done: false })
                : done
                  ? Promise.resolve({ value: undefined as never, done: true })
                  : new Promise((res) => waiters.push(res)),
            return: () => {
              finish();
              return Promise.resolve({ value: undefined as never, done: true });
            },
          };
        },
      };
    },
  };
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
async function settle(pred: () => boolean, tries = 60): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (pred()) return;
    await tick();
  }
}

describe('createPluginBackend / openPlugin — a real plugin over a WorkspaceTesting doc', () => {
  let doc: WorkspaceDoc;
  let selectionStream: ReturnType<typeof pushable>;
  let surface: WorkspaceSurface;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({ workspaceId: `plug-${crypto.randomUUID()}` });
    setCurrentDoc(doc);
    const pageId = doc.getPages()[0]!.id;
    useActivePageStore.setState({ activePageId: pageId });
    useSceneStore.setState({ graph: doc.getPage(pageId)!.sceneGraph });
    useSelectionStore.setState({ selectedIds: [], hoveredId: null });

    selectionStream = pushable();
    const empty = pushable<never>();
    const events = {
      selectionChanged: (opts?: { signal?: AbortSignal }) => selectionStream.iterable(opts?.signal),
      pageChanged: (opts?: { signal?: AbortSignal }) => empty.iterable(opts?.signal),
      nodeAdded: (_f?: unknown, opts?: { signal?: AbortSignal }) => empty.iterable(opts?.signal),
      nodeChanged: (_f?: unknown, opts?: { signal?: AbortSignal }) => empty.iterable(opts?.signal),
      nodeRemoved: (_f?: unknown, opts?: { signal?: AbortSignal }) => empty.iterable(opts?.signal),
    };

    surface = {
      // Only the scene + selection reads are needed by the plugin backend; the
      // full `createWorkspaceReads` also pulls theme reads that touch `document`
      // (unavailable in the node test env).
      reads: { ...createSceneReads(doc), ...createSelectionReads() },
      events,
      transact: <T,>(label: string, fn: (a: typeof actions) => Promise<T>) => doc.atomic(label, () => fn(actions)),
    } as unknown as WorkspaceSurface;
  });

  it('reads the real selection (R1) and writes; each action is ONE undo entry', async () => {
    const graph = doc.getPage(doc.getPages()[0]!.id)!.sceneGraph;

    // Seed a node and select it, so the plugin has something REAL to read.
    const seed = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    seed.name = 'Seed';
    graph.addNode(seed);
    useSelectionStore.setState({ selectedIds: [seed.id], hoveredId: null });

    const baseUndo = doc.undo.undoStackLength;

    let seenSelectionName: string | undefined;
    await openPlugin(
      {
        main(api) {
          const figma = api as FigmaSessionLike;
          // READ (R1): the plugin sees the real, selected seed node.
          seenSelectionName = figma.currentPage.selection[0]?.name;
          // WRITE: creates a rect → lands as the 'plugin: run' action.
          figma.createRectangle();
          // react to selection changes, each firing its OWN action.
          figma.on('selectionchange', () => {
            figma.createRectangle();
          });
        },
      },
      'figma',
      surface,
    );

    // R1 read round-tripped through the real doc.
    expect(seenSelectionName).toBe('Seed');

    // main() wrote a rect + it committed as ONE undo entry.
    const afterRun = [...graph.getAllNodes().values()];
    expect(afterRun.filter((n) => n.type === 'rect')).toHaveLength(1);
    expect(doc.undo.undoStackLength).toBe(baseUndo + 1);

    // a selection change fires the handler → a SECOND rect + a SECOND undo entry.
    useSelectionStore.setState({ selectedIds: [], hoveredId: null });
    selectionStream.push({ kind: 'selectionChanged', selectedIds: [], hoveredId: null });
    await settle(() => doc.undo.undoStackLength === baseUndo + 2);

    expect([...graph.getAllNodes().values()].filter((n) => n.type === 'rect')).toHaveLength(2);
    expect(doc.undo.undoStackLength).toBe(baseUndo + 2);

    // and one undo reverts exactly the last action (the second rect).
    doc.undo.undo();
    expect([...graph.getAllNodes().values()].filter((n) => n.type === 'rect')).toHaveLength(1);
  });

  it('without a pluginId, figma.clientStorage.getAsync throws Unimplemented (no identity → no scoped storage)', async () => {
    let figma: FigmaSessionLike | undefined;
    await openPlugin(
      {
        main(api) {
          figma = api as FigmaSessionLike;
        },
      },
      'figma',
      surface,
    );
    expect(() => figma!.clientStorage.getAsync).toThrow(/not implemented/i);
  });
});

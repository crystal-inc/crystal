/**
 * Measurement (not a gate): opening a modern bench document through the Yjs
 * workspace vs the compact store (stage S4 client core), and the cost of one
 * edit on each.
 *
 *   NODE_OPTIONS=--expose-gc pnpm --filter=@repo/product exec node --expose-gc \
 *     ./node_modules/vitest/vitest.mjs run __tests__/editor/bench/compactOpen.bench.test.ts
 *
 * `COMPACT_BENCH_SCENES=modern-10k,modern-100k` picks the scenes. Prints one
 * JSON line per scene.
 */
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { encodeSnapshot } from '@repo/document-ops';
import { CompactDocument, CompactSceneGraph } from '@repo/engine/compact';
import { compactFromWorkspaceDoc, WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { computeImageHash } from '@repo/shared';
import type { SceneGraphLike } from '@repo/engine/scene';
import { populateModernBench } from '@/features/editor/bench/modern/populateModernBench';
import type { ModernBenchSceneId } from '@/features/editor/bench/modern/catalog';

const gc = (globalThis as { gc?: () => void }).gc;
const scenes = (process.env.COMPACT_BENCH_SCENES ?? 'modern-10k').split(
  ',',
) as ModernBenchSceneId[];

function heap(): number {
  gc?.();
  gc?.();
  return process.memoryUsage().heapUsed;
}

const ms = (start: number) => Math.round((performance.now() - start) * 10) / 10;

function editCost(
  graphs: readonly SceneGraphLike[],
  runs: number,
): Record<string, number> {
  const graph = graphs[0]!;
  const ids = [...graph.getAllNodes().keys()].slice(0, runs);
  const texts = [...graph.getAllNodes().values()]
    .filter((node) => node.components.text)
    .map((node) => node.id)
    .slice(0, 200);
  const out: Record<string, number> = {};
  const time = (name: string, count: number, fn: () => void) => {
    const start = performance.now();
    fn();
    out[name] =
      Math.round(((performance.now() - start) * 1000) / Math.max(1, count)) /
      1000;
  };
  time('transformMs', ids.length, () =>
    ids.forEach((id, i) => graph.updateComponent(id, 'transform', { x: i })),
  );
  time('renameMs', ids.length, () =>
    ids.forEach((id, i) => graph.updateNode(id, { name: `n${i}` })),
  );
  time('opacityMs', ids.length, () =>
    ids.forEach((id) =>
      graph.updateComponent(id, 'appearance', { opacity: 0.5 }),
    ),
  );
  time('fillInsertMs', 200, () =>
    ids.slice(0, 200).forEach((id) =>
      graph.insertCollectionItem(id, 'fills', {
        paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
        opacity: 1,
        visible: true,
      }),
    ),
  );
  time('textEditMs', texts.length, () =>
    texts.forEach((id, i) =>
      graph.editTextBody(id, (body) => body.setPlainText(`t${i}`)),
    ),
  );
  time('batch1000TransformMs', 1, () =>
    graph.batchUpdate(() =>
      ids.forEach((id, i) => graph.updateComponent(id, 'transform', { y: i })),
    ),
  );
  return out;
}

describe('compact open measurement', () => {
  it.each(scenes)(
    '%s',
    async (scene) => {
      const imageBytes = new Uint8Array(
        readFileSync(
          new URL(
            '../../../src/assets/img/sample-profile.jpg',
            import.meta.url,
          ),
        ),
      );
      const resources = {
        images: [{ id: computeImageHash(imageBytes), bytes: imageBytes }],
        fonts: [],
      };
      const source = await WorkspaceTesting.open({
        workspaceId: `compact-bench-${scene}`,
      });
      await populateModernBench(source, scene, resources);
      const snapshot = source.captureSnapshot();
      const pageIds = source.getPages().map((page) => page.id);

      // Yjs: rebuild the workspace from its update, every page's graph built.
      const yjsHeapBefore = heap();
      let start = performance.now();
      const yjs = await WorkspaceDoc.createEphemeralFromSnapshot(snapshot);
      const yjsNodes = yjs
        .getPages()
        .reduce((sum, page) => sum + page.sceneGraph.getAllNodes().size, 0);
      const yjsOpenMs = ms(start);
      const yjsHeap = heap() - yjsHeapBefore;

      // Compact: conversion (the migration step, once per stored document)…
      start = performance.now();
      const { state } = compactFromWorkspaceDoc(source, 1);
      const convertMs = ms(start);
      start = performance.now();
      const bytes = encodeSnapshot(state);
      const encodeMs = ms(start);

      // …then opening the snapshot: base chunk, every page decoded and graphed.
      const compactHeapBefore = heap();
      start = performance.now();
      const compact = CompactDocument.fromSnapshot(bytes);
      for (const pageId of pageIds) compact.loadPage(pageId);
      const compactDecodeMs = ms(start);
      const graphStart = performance.now();
      const graphs = pageIds.map(
        (pageId) => new CompactSceneGraph(compact, pageId),
      );
      const compactNodes = graphs.reduce(
        (sum, graph) => sum + graph.getAllNodes().size,
        0,
      );
      const compactGraphMs = ms(graphStart);
      const compactOpenMs = ms(start);
      const compactHeap = heap() - compactHeapBefore;

      // Lazy: only the first page.
      start = performance.now();
      const lazy = CompactDocument.fromSnapshot(bytes);
      new CompactSceneGraph(lazy, pageIds[0]!);
      const compactFirstPageMs = ms(start);

      const runs = 1000;
      const yjsEdits = editCost(
        yjs.getPages().map((page) => page.sceneGraph),
        runs,
      );
      const compactEdits = editCost(graphs, runs);
      const pendingOps = compact.pendingBatches.reduce(
        (sum, batch) => sum + batch.ops.length,
        0,
      );
      const opBytes = new TextEncoder().encode(
        JSON.stringify(compact.pendingBatches.slice(0, runs)),
      ).length;

      console.log(
        JSON.stringify({
          scene,
          nodes: { yjs: yjsNodes, compact: compactNodes },
          bytes: {
            yjsUpdate: snapshot.update.byteLength,
            cds2: bytes.byteLength,
          },
          openMs: {
            yjs: yjsOpenMs,
            compact: compactOpenMs,
            compactDecode: compactDecodeMs,
            compactGraphs: compactGraphMs,
            compactFirstPage: compactFirstPageMs,
          },
          heapMiB: {
            yjs: Math.round(yjsHeap / 2 ** 20),
            compact: Math.round(compactHeap / 2 ** 20),
          },
          migrationMs: { convert: convertMs, encode: encodeMs },
          perEditMs: { yjs: yjsEdits, compact: compactEdits },
          compactOutbox: {
            batches: compact.pendingBatches.length,
            ops: pendingOps,
            firstThousandBatchesJsonBytes: opBytes,
          },
          gc: gc !== undefined,
        }),
      );
      await yjs.destroy();
      await source.destroy();
    },
    1_800_000,
  );
});

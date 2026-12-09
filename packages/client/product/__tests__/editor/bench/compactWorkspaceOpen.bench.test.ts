/**
 * Measurement (not a gate): opening a modern bench document as an
 * editor-ready `WorkspaceDoc` — every page graph built, indexes bound, token
 * store and history attached — on the Yjs store vs the compact store (CDS2
 * snapshot → compact document → page graphs), eager and lazy.
 *
 *   pnpm --filter=@repo/product exec node --expose-gc \
 *     ./node_modules/vitest/vitest.mjs run --project profiler-bench \
 *     __tests__/editor/bench/compactWorkspaceOpen.bench.test.ts
 *
 * `COMPACT_BENCH_SCENES=modern-10k,modern-100k` picks the scenes. Prints one
 * JSON line per scene.
 */
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { encodeSnapshot } from '@repo/document-ops';
import { compactFromWorkspaceDoc, WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { computeImageHash } from '@repo/shared';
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
const mib = (bytes: number) => Math.round(bytes / 2 ** 20);

function nodeCount(doc: WorkspaceDoc): number {
  return doc
    .getPages()
    .reduce((sum, page) => sum + page.sceneGraph.getAllNodes().size, 0);
}

describe('compact WorkspaceDoc open measurement', () => {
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
        workspaceId: `compact-ws-bench-${scene}`,
        backend: 'yjs',
      });
      await populateModernBench(source, scene, resources);
      const yjsSnapshot = source.captureSnapshot();
      const { state } = compactFromWorkspaceDoc(source, 1);
      const cds2 = encodeSnapshot(state);
      const firstPageId = source.getPages()[0]!.id;
      const pageCount = source.getPages().length;
      await source.destroy();

      let before = heap();
      let start = performance.now();
      const yjs = await WorkspaceDoc.createEphemeralFromSnapshot(yjsSnapshot);
      const yjsNodes = nodeCount(yjs);
      const yjsOpenMs = ms(start);
      const yjsHeap = heap() - before;
      await yjs.destroy();

      before = heap();
      start = performance.now();
      const eager = await WorkspaceTesting.openCompact({
        workspaceId: `compact-ws-bench-${scene}`,
        compact: { snapshot: cds2, eagerPages: true },
      });
      const compactNodes = nodeCount(eager);
      const compactOpenMs = ms(start);
      const compactHeap = heap() - before;
      await eager.destroy();

      before = heap();
      start = performance.now();
      const lazy = await WorkspaceTesting.openCompact({
        workspaceId: `compact-ws-bench-${scene}`,
        compact: { snapshot: cds2, eagerPages: false, firstPageId },
      });
      const firstPageNodes = lazy
        .getPage(firstPageId)!
        .sceneGraph.getAllNodes().size;
      const lazyFirstPageMs = ms(start);
      const lazyHeap = heap() - before;
      start = performance.now();
      await lazy.loadRemainingPages();
      const lazyRestMs = ms(start);
      await lazy.destroy();

      console.log(
        JSON.stringify({
          scene,
          pages: pageCount,
          nodes: {
            yjs: yjsNodes,
            compact: compactNodes,
            lazyFirstPage: firstPageNodes,
          },
          bytes: {
            yjsUpdate: yjsSnapshot.update.byteLength,
            cds2: cds2.byteLength,
          },
          editorReadyOpenMs: {
            yjs: yjsOpenMs,
            compactEager: compactOpenMs,
            compactLazyFirstPage: lazyFirstPageMs,
            compactLazyRest: lazyRestMs,
          },
          heapMiB: {
            yjs: mib(yjsHeap),
            compactEager: mib(compactHeap),
            compactLazyFirstPage: mib(lazyHeap),
          },
          gc: gc !== undefined,
        }),
      );
    },
    1_800_000,
  );
});

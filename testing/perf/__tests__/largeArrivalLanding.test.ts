/**
 * A large insert on the displayed page reaches render-core in bounded slices.
 *
 * A ~3k-node nested-Flex forest is inserted onto the page root in one action.
 * The renderer stages it: no frame sends more than a slice of it, the frames
 * keep coming until it is all on the wire, and the loop sleeps afterwards.
 * Counts, not time; the per-frame wall clock is printed for a human only.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import type { SceneGraph } from '@repo/engine/scene';
import { bootEditor, type BootedEditor } from '../src/boot/bootEditor';

let booted: BootedEditor | null = null;
afterEach(async () => {
  await booted?.destroy();
  booted = null;
});

function flexFrame(
  direction: 'horizontal' | 'vertical',
  width: number,
  height: number,
) {
  return createNode('frame', {
    transform: { x: 0, y: 0, width, height },
    children: {
      clipContent: false,
      flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction },
    },
  });
}

/** 1 root + 30 columns × (1 + 10 rows × (1 + 9 rects)) = 3031 nodes. */
function insertForest(graph: SceneGraph): number {
  const root = createNode('frame', {
    transform: { x: 100, y: 100, width: 3000, height: 2000 },
    children: { clipContent: false },
  });
  graph.addNode(root, null);
  let count = 1;
  for (let c = 0; c < 30; c += 1) {
    const column = flexFrame('vertical', 90, 600);
    graph.addNode(column, root.id);
    count += 1;
    for (let r = 0; r < 10; r += 1) {
      const row = flexFrame('horizontal', 90, 50);
      graph.addNode(row, column.id);
      count += 1;
      for (let i = 0; i < 9; i += 1) {
        graph.addNode(
          createNode('rect', {
            transform: { x: 0, y: 0, width: 8, height: 8 },
          }),
          row.id,
        );
        count += 1;
      }
    }
  }
  return count;
}

describe('large arrival landing', () => {
  it('sends a large insert in bounded slices, then sleeps', async () => {
    booted = await bootEditor({
      workspaceId: 'landing-1',
      width: 1200,
      height: 800,
      dpr: 1,
    });
    booted.flushFrames(3);
    const page = booted.doc.getPages()[0]!;
    let nodes = 0;
    await booted.doc.atomic('insert forest', () => {
      nodes = insertForest(page.sceneGraph as unknown as SceneGraph);
    });
    const perFrame: number[] = [];
    const frameMs: number[] = [];
    let total = 0;
    for (let i = 0; i < 400 && booted.pending() > 0; i += 1) {
      booted.resetCounters();
      const started = performance.now();
      booted.flushFrames(1);
      frameMs.push(performance.now() - started);
      perFrame.push(booted.counts.deltaRecords);
      total += booted.counts.deltaRecords;
    }
    console.info(
      `[landing] ${nodes} nodes, ${perFrame.length} frames, records ${perFrame.join(' ')}, records/frame max ${Math.max(...perFrame)}, ms/frame ${frameMs.map((ms) => ms.toFixed(1)).join(' ')}`,
    );
    expect(booted.pending()).toBe(0);
    expect(total).toBeGreaterThanOrEqual(nodes);
    expect(perFrame.filter((n) => n > 0).length).toBeGreaterThan(2);
    // A slice, plus the reveal's re-encode of geometry it settled.
    expect(Math.max(...perFrame)).toBeLessThan(nodes / 2);
  }, 120_000);
});

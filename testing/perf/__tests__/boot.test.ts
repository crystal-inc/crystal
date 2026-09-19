import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { bootEditor, type BootedEditor } from '../src/boot/bootEditor';

let booted: BootedEditor | null = null;
afterEach(async () => {
  await booted?.destroy();
  booted = null;
});

describe('headless editor boot', () => {
  it('pushes an initial bulk delta on the first frame', async () => {
    booted = await bootEditor({
      workspaceId: 'boot-1',
      width: 1200,
      height: 800,
      dpr: 1,
    });
    booted.flushFrames(1);
    expect(booted.counts.bulkCalls).toBeGreaterThanOrEqual(1);
    expect(booted.counts.renderCalls).toBeGreaterThanOrEqual(1);
  });

  it('goes back to sleep when nothing happens', async () => {
    booted = await bootEditor({
      workspaceId: 'boot-2',
      width: 1200,
      height: 800,
      dpr: 1,
    });
    booted.flushFrames(5);
    booted.resetCounters();
    booted.flushFrames(10);
    expect(booted.counts.renderCalls).toBe(0);
  });

  /**
   * Not in the brief. It separates ASLEEP from DEAD, which the first two cases
   * together cannot: the first already rules out an engine that never booted
   * (it asserts a render after one flush), but neither notices an engine that
   * booted, painted its first frame, and then lost the ability to wake — a
   * dropped or prematurely unsubscribed wake source passes both and fails only
   * here.
   *
   * It also pins `bulkCalls` at zero, so a regression that answers an ordinary
   * edit with a full re-seed fails at this boundary rather than silently
   * inflating every scenario measured later.
   */
  it('wakes on a document edit and pushes an incremental delta', async () => {
    booted = await bootEditor({
      workspaceId: 'boot-3',
      width: 1200,
      height: 800,
      dpr: 1,
    });
    booted.flushFrames(5);
    booted.resetCounters();

    const page = booted.doc.getPages()[0]!;
    await booted.doc.atomic('add rect', () => {
      page.sceneGraph.addNode(
        createNode('rect', {
          transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
        }),
      );
    });

    booted.flushFrames(3);
    expect(booted.counts.renderCalls).toBeGreaterThanOrEqual(1);
    expect(booted.counts.applyCalls).toBeGreaterThanOrEqual(1);
    expect(booted.counts.bulkCalls).toBe(0);
    expect(booted.counts.deltaBytes).toBeGreaterThan(0);
  });
});

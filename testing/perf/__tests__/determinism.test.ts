import { describe, expect, it } from 'vitest';
import { DEFAULT_VIEWPORT, worldToScreen } from '@repo/engine/geometry';
import { createNode } from '@repo/engine/nodes';
import { bootEditor } from '../src/boot/bootEditor';
import type { HostCounts } from '../src/host/recordingHost';

/**
 * The harness's central claim: two runs of one scenario in one process must agree EXACTLY.
 * `toEqual` on the whole counts object, never field by field, so a counter added to
 * `HostCounts` later is covered automatically.
 */

async function idleRun(): Promise<HostCounts> {
  const booted = await bootEditor({
    workspaceId: 'det',
    width: 1200,
    height: 800,
    dpr: 1,
  });
  try {
    booted.flushFrames(3);
    return { ...booted.counts };
  } finally {
    await booted.destroy();
  }
}

function pointer(
  canvas: HTMLCanvasElement,
  type: 'pointerdown' | 'pointerup',
  x: number,
  y: number,
): void {
  // jsdom implements MouseEvent but not PointerEvent; the engine only reads fields
  // a MouseEvent already carries, so it's indistinguishable to it.
  const Ctor =
    (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ??
    window.MouseEvent;
  const event = new Ctor(type, {
    clientX: x,
    clientY: y,
    button: 0,
    buttons: type === 'pointerdown' ? 1 : 0,
    bubbles: true,
    cancelable: true,
  });
  for (const [key, value] of [
    ['pointerId', 1],
    ['isPrimary', true],
    ['pointerType', 'mouse'],
  ] as const) {
    Object.defineProperty(event, key, { value, configurable: true });
  }
  canvas.dispatchEvent(event);
}

function wheel(
  canvas: HTMLCanvasElement,
  deltaX: number,
  deltaY: number,
): void {
  canvas.dispatchEvent(
    new window.WheelEvent('wheel', {
      deltaX,
      deltaY,
      deltaMode: 0,
      clientX: 600,
      clientY: 400,
      bubbles: true,
      cancelable: true,
    }),
  );
}

/**
 * MEASURE, then DISTURB, in that order: a scenario that only measures proves nothing about
 * leakage, since it would agree with itself regardless of whether singletons carry over. This
 * one ends by panning the camera hard through real wheel input, so the NEXT run boots into a
 * deliberately polluted editor — matching numbers are then a statement about
 * `resetModuleGlobals`, not a coincidence. Measures via CLICKING because `chromeBytes` responds
 * to the camera (where the pointer lands in world space depends on it).
 */
async function clickSelectRunThenPanAway(
  workspaceId: string,
): Promise<HostCounts> {
  const booted = await bootEditor({
    workspaceId,
    width: 1200,
    height: 800,
    dpr: 1,
  });
  try {
    booted.flushFrames(3);

    const page = booted.doc.getPages()[0]!;
    await booted.doc.atomic('add rect', () => {
      page.sceneGraph.addNode(
        createNode('rect', {
          transform: { x: 100, y: 100, width: 200, height: 200, rotation: 0 },
        }),
      );
    });
    booted.flushFrames(3);
    booted.resetCounters();

    // Project the document-space click using the camera a fresh editor should have.
    // Leave the actual camera untouched so an inherited pan still makes this click miss.
    const click = worldToScreen({ x: 200, y: 200 }, DEFAULT_VIEWPORT);
    pointer(booted.canvas, 'pointerdown', click.x, click.y);
    pointer(booted.canvas, 'pointerup', click.x, click.y);
    booted.flushFrames(3);
    expect(booted.selectionCount()).toBe(1);
    const measured = { ...booted.counts };

    // Disturb, AFTER measuring, for whoever runs next.
    for (let i = 0; i < 5; i += 1) wheel(booted.canvas, 300, 300);
    booted.flushFrames(2);
    expect(booted.counts.viewportPushes).toBeGreaterThan(
      measured.viewportPushes,
    );

    return measured;
  } finally {
    await booted.destroy();
  }
}

describe('determinism', () => {
  it('two consecutive runs in one process agree exactly', async () => {
    expect(await idleRun()).toEqual(await idleRun());
  });

  it('agree exactly even when the run before them left the editor dirty', async () => {
    const first = await clickSelectRunThenPanAway('det-dirty-1');
    const second = await clickSelectRunThenPanAway('det-dirty-2');
    const third = await clickSelectRunThenPanAway('det-dirty-3');

    // Asserted, not just compared: three equal runs emitting NO chrome would also pass toEqual.
    expect(first.chromeBytes).toBeGreaterThan(0);
    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });
});

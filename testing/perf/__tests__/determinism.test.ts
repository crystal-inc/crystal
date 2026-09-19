import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { bootEditor } from '../src/boot/bootEditor';
import type { HostCounts } from '../src/host/recordingHost';

/**
 * The harness's central claim: counting WORK instead of timing it is only worth
 * doing if the count is reproducible, so two runs of one scenario in one
 * process must agree EXACTLY. `toEqual` on the whole counts object, never field
 * by field — a counter added to `HostCounts` later is then covered by these
 * assertions the day it lands, with no test to remember to update.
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
  // jsdom implements MouseEvent but not PointerEvent; the engine reads only
  // `clientX/Y`, `button` and the pointer identity fields, so a MouseEvent
  // carrying those is indistinguishable to it.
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

function wheel(canvas: HTMLCanvasElement, deltaX: number, deltaY: number): void {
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
 * MEASURE, then DISTURB — and in that order, which is the whole design.
 *
 * A scenario that only measures proves nothing about leakage: it would agree
 * with itself whether or not the editor's singletons carry. This one ends by
 * panning the camera hard through real wheel input, so the run AFTER it boots
 * into a deliberately polluted editor. Run 2's numbers matching run 1's is then
 * a statement about `resetModuleGlobals`, not a coincidence.
 *
 * The measured part selects by CLICKING: `chromeBytes` is the counter that
 * responds to a camera, because where the pointer lands in world space is a
 * function of it. Measured before `resetModuleGlobals` existed, this scenario
 * reported `chromeBytes` 270 then 0 — the second click missed the rect entirely.
 */
async function clickSelectRunThenPanAway(workspaceId: string): Promise<HostCounts> {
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

    // World (200, 200) at the default camera (0, 0 @ 1.25) is screen (250, 250)
    // — the middle of that rect, and empty canvas under any other camera.
    pointer(booted.canvas, 'pointerdown', 250, 250);
    pointer(booted.canvas, 'pointerup', 250, 250);
    booted.flushFrames(3);
    const measured = { ...booted.counts };

    // Disturb, AFTER measuring, for whoever runs next.
    for (let i = 0; i < 5; i += 1) wheel(booted.canvas, 300, 300);
    booted.flushFrames(2);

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

    // Asserted rather than merely compared: three equal runs of a scenario that
    // emitted no chrome at all would satisfy `toEqual` while measuring nothing.
    expect(first.chromeBytes).toBeGreaterThan(0);
    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });
});

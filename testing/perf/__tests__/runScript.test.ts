import { afterEach, describe, expect, it } from 'vitest';
import { bootEditor, type BootedEditor } from '../src/boot/bootEditor';
import { runScript } from '../src/script/runScript';

let booted: BootedEditor | null = null;
afterEach(async () => {
  await booted?.destroy();
  booted = null;
});

describe('runScript', () => {
  it('dispatches one pointer sequence and reports each phase once', async () => {
    booted = await bootEditor({ workspaceId: 'script', width: 1200, height: 800, dpr: 1 });
    const outcomes = await runScript(booted, {
      id: 't',
      scene: 'mixed-1k',
      steps: [
        { kind: 'pointer', phase: 'drag', from: [10, 10], to: [400, 400], steps: 20 },
        { kind: 'idle', phase: 'idle', frames: 5 },
      ],
    });
    expect(outcomes.map((o) => o.phase)).toEqual(['drag', 'idle']);
    expect(outcomes.every((o) => o.executed)).toBe(true);
  });

  it('records an explicit skip rather than passing silently', async () => {
    booted = await bootEditor({ workspaceId: 'skip', width: 1200, height: 800, dpr: 1 });
    const outcomes = await runScript(booted, {
      id: 't',
      scene: 'mixed-1k',
      steps: [{ kind: 'remote', phase: 'mp', frames: 1 } as never],
    });
    expect(outcomes[0]!.executed).toBe(false);
    expect(outcomes[0]!.skipReason).toBeTruthy();
  });

  /**
   * Not in the brief. `pointer` and `idle` above never touch `booted.canvas`
   * for real button/shift state or verify WHERE each pointermove landed;
   * `key`, `camera`, and `settle`'s two termination facts have no coverage at
   * all otherwise, and they are exactly the branches this interpreter added
   * beyond the two required cases.
   */

  it('interpolates pointermoves ending exactly at `to`, with the requested buttons/shift held throughout', async () => {
    booted = await bootEditor({ workspaceId: 'pointer-shape', width: 1200, height: 800, dpr: 1 });
    const seen: Array<{ type: string; x: number; y: number; buttons: number; shift: boolean }> =
      [];
    const record = (e: Event) => {
      const p = e as PointerEvent;
      seen.push({ type: p.type, x: p.clientX, y: p.clientY, buttons: p.buttons, shift: p.shiftKey });
    };
    for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
      booted.canvas.addEventListener(type, record);
    }
    try {
      const outcomes = await runScript(booted, {
        id: 't',
        scene: 'mixed-1k',
        steps: [
          { kind: 'pointer', phase: 'drag', from: [0, 0], to: [100, 200], steps: 4, shift: true },
        ],
      });
      expect(outcomes).toEqual([{ phase: 'drag', executed: true }]);
      // down, 4 moves, up
      expect(seen).toHaveLength(6);
      expect(seen[0]).toMatchObject({ type: 'pointerdown', x: 0, y: 0, buttons: 1, shift: true });
      expect(seen[1]).toMatchObject({ type: 'pointermove', x: 25, y: 50, buttons: 1 });
      expect(seen[2]).toMatchObject({ type: 'pointermove', x: 50, y: 100, buttons: 1 });
      expect(seen[3]).toMatchObject({ type: 'pointermove', x: 75, y: 150, buttons: 1 });
      // The LAST move lands exactly on `to` — not merely close to it.
      expect(seen[4]).toMatchObject({ type: 'pointermove', x: 100, y: 200, buttons: 1 });
      expect(seen[5]).toMatchObject({ type: 'pointerup', x: 100, y: 200, buttons: 0, shift: true });
    } finally {
      for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
        booted.canvas.removeEventListener(type, record);
      }
    }
  });

  it('key step fires `repeat` keydowns (marked repeat after the first) then one keyup, on window', async () => {
    booted = await bootEditor({ workspaceId: 'key', width: 1200, height: 800, dpr: 1 });
    const seen: string[] = [];
    const onDown = (e: KeyboardEvent) => seen.push(`down:${e.key}:${e.ctrlKey}:${e.repeat}`);
    const onUp = (e: KeyboardEvent) => seen.push(`up:${e.key}`);
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    try {
      const outcomes = await runScript(booted, {
        id: 't',
        scene: 'mixed-1k',
        steps: [{ kind: 'key', phase: 'nudge', key: 'ArrowRight', ctrl: true, repeat: 3 }],
      });
      expect(outcomes).toEqual([{ phase: 'nudge', executed: true }]);
      expect(seen).toEqual([
        'down:ArrowRight:true:false',
        'down:ArrowRight:true:true',
        'down:ArrowRight:true:true',
        'up:ArrowRight',
      ]);
    } finally {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    }
  });

  it('camera step sets the viewport directly and wakes the loop for `frames` frames', async () => {
    booted = await bootEditor({ workspaceId: 'camera', width: 1200, height: 800, dpr: 1 });
    booted.flushFrames(3);
    booted.resetCounters();

    const outcomes = await runScript(booted, {
      id: 't',
      scene: 'mixed-1k',
      steps: [{ kind: 'camera', phase: 'pan', x: 500, y: -300, scale: 2, frames: 3 }],
    });

    expect(outcomes).toEqual([{ phase: 'pan', executed: true }]);
    // The camera moved, so the engine had to wake at least once to push it —
    // an inert `setViewport` (or one that never reached `ViewportManager`)
    // would leave this at 0, same shape as `boot.test.ts`'s sleep assertion.
    expect(booted.counts.viewportPushes).toBeGreaterThan(0);
  });

  it('settle stops as soon as the loop quiesces and reports which fact ended it', async () => {
    booted = await bootEditor({ workspaceId: 'settle-quiesce', width: 1200, height: 800, dpr: 1 });
    const outcomes = await runScript(booted, {
      id: 't',
      scene: 'mixed-1k',
      steps: [{ kind: 'settle', phase: 'settle', maxFrames: 20 }],
    });
    expect(outcomes[0]!.phase).toBe('settle');
    expect(outcomes[0]!.executed).toBe(true);
    expect(outcomes[0]!.note).toMatch(/^settled after \d+ frames?$/);
    expect(booted.pending()).toBe(0);
  });

  it('settle hits its frame cap and reports that it did NOT quiesce', async () => {
    // Right after `bootEditor`, `init` has already armed one queued callback
    // that has not run yet — `flushFrames(1)` here always runs exactly 1 (see
    // `boot.test.ts`'s first case). A cap of 0 therefore guarantees the loop
    // is stopped before it can drain that callback, deterministically forcing
    // the "did not quiesce" branch rather than hoping for a slow frame.
    booted = await bootEditor({ workspaceId: 'settle-cap', width: 1200, height: 800, dpr: 1 });
    expect(booted.pending()).toBeGreaterThan(0);

    const outcomes = await runScript(booted, {
      id: 't',
      scene: 'mixed-1k',
      steps: [{ kind: 'settle', phase: 'settle', maxFrames: 0 }],
    });

    expect(outcomes[0]!.executed).toBe(true);
    expect(outcomes[0]!.note).toMatch(/hit maxFrames cap \(0\) without settling/);
    expect(booted.pending()).toBeGreaterThan(0);
  });
});

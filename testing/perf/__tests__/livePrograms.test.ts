import { describe, expect, it } from 'vitest';
import { bootEditor } from '../src/boot/bootEditor';
import { loadScene } from '../src/scene/loadScene';
import { SCENE_MANIFEST } from '../src/scene/sceneManifest';
import { runScenario, UNAVAILABLE_METRICS } from '../src/metrics/collect';
import { loadScriptFile } from '../src/script/scriptCatalog';
import type { PerfResult } from '../src/metrics/result';

const SCENE = 'programs-51';
/** `buildProgramBenchScene` writes one fill and one effect definition. */
const DEFINITIONS = 2;

function value(
  results: PerfResult[],
  phase: string,
  metric: string,
): PerfResult {
  const found = results.find((r) => r.phase === phase && r.metric === metric);
  if (!found) throw new Error(`no ${metric} record in phase ${phase}`);
  return found;
}

/**
 * What this headless harness can and cannot see of live programs.
 *
 * CAN: the definition channel (`registerProgram` / `unregisterProgram` on the
 * recording host) and every frame the TypeScript loop initiates.
 *
 * CANNOT: render-core's own liveness. A live program keeps the RENDERER busy —
 * render-core reports it through `readFrameMetrics` (`programLiveVisible`,
 * `programEffectBakes`) and asks for another frame by returning nonzero from
 * `render`. No render-core runs here: the recording host implements no
 * `readFrameMetrics` and its `render` always returns 0, so the live re-render
 * loop is never exercised and the TypeScript side goes to sleep as for any
 * static scene. A regression in program repaint cost is invisible here.
 */
describe('live programs', () => {
  it('registers each definition exactly once, before the scene, and never again while idle', async () => {
    const booted = await bootEditor({
      workspaceId: 'live-programs',
      width: 1200,
      height: 800,
      dpr: 1,
    });
    try {
      await loadScene(booted.doc, SCENE);
      booted.flushFrames(3);

      expect(booted.counts.programRegistrations).toBe(DEFINITIONS);
      expect(booted.counts.programWireIdsRegistered).toBe(DEFINITIONS);
      expect(booted.counts.programUnregistrations).toBe(0);
      // The scene's every node reached the wire in the bulk.
      expect(booted.counts.deltaRecords).toBe(SCENE_MANIFEST[SCENE]!.nodeCount);

      booted.resetCounters();
      booted.flushFrames(120);
      expect(booted.counts.programRegistrations).toBe(0);
      expect(booted.counts.programUnregistrations).toBe(0);
      // With render returning 0 the loop sleeps: no frame is initiated while idle.
      expect(booted.counts.renderCalls).toBe(0);
      expect(booted.pending()).toBe(0);
    } finally {
      await booted.destroy();
    }
  });

  it('live-programs: no definition pushes in the idle phase; render-core program counters are unavailable', async () => {
    const script = loadScriptFile('live-programs');
    expect(script.scene).toBe(SCENE);
    const results = await runScenario({ scene: script.scene, script });

    const registrations = value(results, 'idle', 'hostProgramRegistrations');
    expect(registrations.unavailable).toBe(false);
    expect(registrations.value).toBe(0);
    // The loop is asleep for the whole idle tail (see the describe's note).
    expect(value(results, 'idle', 'framesRendered').value).toBe(0);
    expect(value(results, 'idle', 'framesSignalled').value).toBe(0);

    for (const metric of [
      'programLiveVisible',
      'programEffectBakes',
    ] as const) {
      const record = value(results, 'idle', metric);
      expect(record.unavailable).toBe(true);
      expect(record.value).toBeNull();
      expect(UNAVAILABLE_METRICS.get(metric)).toMatch(/readFrameMetrics/);
    }
  });
});

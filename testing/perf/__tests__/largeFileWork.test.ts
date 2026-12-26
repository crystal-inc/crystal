import { afterEach, describe, expect, it } from 'vitest';
import { bootEditor, type BootedEditor } from '../src/boot/bootEditor';
import { runScenario } from '../src/metrics/collect';
import type { PerfMetric, PerfResult } from '../src/metrics/result';
import { loadScene } from '../src/scene/loadScene';
import { runScript } from '../src/script/runScript';
import { loadScriptFile } from '../src/script/scriptCatalog';

function runCommitted(id: string): Promise<PerfResult[]> {
  const script = loadScriptFile(id);
  return runScenario({ scene: script.scene, script });
}

function measured(
  results: readonly PerfResult[],
  phase: string,
  metric: PerfMetric,
): number {
  const result = results.find((r) => r.phase === phase && r.metric === metric);
  if (!result || result.unavailable)
    throw new Error(`${phase}.${metric} was not measured`);
  return result.value;
}

function expectSilent(results: readonly PerfResult[], phase: string): void {
  const loud = results.filter(
    (r) => r.phase === phase && !r.unavailable && r.value !== 0,
  );
  expect(loud, `work done in ${phase}`).toEqual([]);
}

describe('open-file', () => {
  it('counts the whole opening once, under its own phase', async () => {
    const results = await runCommitted('open-file');

    expect(measured(results, 'open', 'deltaRecords')).toBe(10_000);
    expect(measured(results, 'open', 'hostBulkCount')).toBe(1);
    expect(measured(results, 'open', 'geometryPatches')).toBeGreaterThan(0);
    expect(measured(results, 'open', 'instanceTreeWalks')).toBeGreaterThan(0);
    expectSilent(results, 'idle');
  });
});

describe('undo-all', () => {
  it('shows a large move with one preview, then writes every element once', async () => {
    const results = await runCommitted('undo-all');

    for (const phase of ['undo', 'redo']) {
      expect(measured(results, phase, 'hostModifierPushes'), phase).toBe(1);
      expect(measured(results, phase, 'hostModifierIds'), phase).toBe(10_005);
      expect(measured(results, phase, 'deltaRecords'), phase).toBe(10_005);
    }
    expectSilent(results, 'idle');
  });
});

describe('undo-with-tokens', () => {
  it('checks the token bindings on the first undo and none on the next', async () => {
    const results = await runCommitted('undo-with-tokens');

    expect(measured(results, 'cold', 'tokenBindingChecks')).toBe(2_000);
    expect(measured(results, 'warm', 'tokenBindingChecks')).toBe(0);
    for (const phase of ['cold', 'warm'])
      expect(measured(results, phase, 'deltaRecords'), phase).toBe(1);
    expectSilent(results, 'idle');
  });
});

describe('the history step', () => {
  let booted: BootedEditor | null = null;
  afterEach(async () => {
    await booted?.destroy();
    booted = null;
  });

  it('undoes and redoes a drag in the document', async () => {
    booted = await bootEditor({
      workspaceId: 'history-step',
      width: 1200,
      height: 800,
      dpr: 1,
    });
    await loadScene(booted.doc, 'mixed-1506');
    booted.flushFrames(3);
    const graph = booted.doc.getPages()[0]!.sceneGraph;
    const positions = () =>
      [...graph.getAllNodes().values()].map(
        ({ id, components: { transform } }) => [id, transform.x, transform.y],
      );
    const run = (steps: Parameters<typeof runScript>[1]['steps']) =>
      runScript(booted!, { id: 'history-step', scene: 'mixed-1506', steps });

    const before = positions();
    await run([
      {
        kind: 'pointer',
        phase: 'drag',
        from: [62.5, 62.5],
        to: [187.5, 187.5],
        steps: 5,
      },
      { kind: 'settle', phase: 'drag', maxFrames: 60 },
    ]);
    const moved = positions();
    expect(moved).not.toEqual(before);

    await run([{ kind: 'history', phase: 'undo', action: 'undo' }]);
    expect(positions()).toEqual(before);

    await run([{ kind: 'history', phase: 'redo', action: 'redo' }]);
    expect(positions()).toEqual(moved);
  });
});

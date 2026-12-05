import { describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runScenario } from '../src/metrics/collect';
import type { Script } from '../src/script/types';

/**
 * Most of this suite checks only the committed scripts' STRUCTURE, not full execution:
 * four of them load `mixed-15006`, which costs on the order of a minute each to operate on
 * headlessly, so running all of them through `runScenario` here would add real time to every test
 * run. `resize.json` and `drag-many.json` run for real to catch what structure checks can't:
 * a gesture that silently stops operating on the intended selection.
 *
 * `resize`, `rotate`, `drag-one` and `drag-many` grab a handle/body at an ABSOLUTE screen
 * position, so their `warm` phase is the INVERSE of `cold` (grow then shrink, rotate +90° then
 * -90°) rather than a literal repeat — repeating `cold`'s coordinates verbatim would miss the
 * target (it has physically moved) or drift the scene further on every run.
 */
const DIR = resolve(import.meta.dirname, '../scripts');

function readScript(file: string): Script {
  return JSON.parse(readFileSync(resolve(DIR, file), 'utf8')) as Script;
}

describe('action scripts', () => {
  it('scripts end idle except the variant edit, which measures its last settle', () => {
    for (const file of readdirSync(DIR).filter((f) => f.endsWith('.json'))) {
      const script = readScript(file);
      const last = script.steps.at(-1);
      if (file === 'variant-edit.json') {
        expect(last).toMatchObject({ kind: 'settle', phase: 'warm', maxFrames: 30 });
      } else {
        expect(last?.kind, `${file} must end idle`).toBe('idle');
      }
    }
  });

  it('drag-many measures deferred work after each drop before the next gesture', () => {
    const script = readScript('drag-many.json');
    expect(script.steps.map(({ kind, phase }) => [kind, phase])).toEqual([
      ['camera', 'setup'],
      ['pointer', 'setup'],
      ['pointer', 'cold'],
      ['settle', 'cold-settle'],
      ['pointer', 'warm'],
      ['settle', 'warm-settle'],
      ['idle', 'idle'],
    ]);
  });

  it('drag-all zooms the full mixed-10k scene into view before selecting and moving it', () => {
    const script = readScript('drag-all.json');
    expect(script.scene).toBe('mixed-15006');
    expect(script.steps.map(({ kind, phase }) => [kind, phase])).toEqual([
      ['camera', 'setup'],
      ['pointer', 'setup'],
      ['pointer', 'cold'],
      ['settle', 'cold-settle'],
      ['pointer', 'warm'],
      ['settle', 'warm-settle'],
      ['idle', 'idle'],
    ]);
    expect(script.steps[0]).toMatchObject({ kind: 'camera', scale: 0.02 });
    expect(script.steps[1]).toMatchObject({
      kind: 'pointer',
      from: [1190, 790],
      to: [-10, -10],
    });
    for (const step of script.steps.slice(1, 6)) {
      expect(step.expectSelectionCount).toBe(10_005);
    }
  });
});

describe('execution smoke test', () => {
  it('drag-many.json: both drags retain the same 49 selected targets', async () => {
    const script = readScript('drag-many.json');
    await expect(runScenario({ scene: script.scene, script })).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          script: 'drag-many',
          phase: 'warm',
          metric: 'deltaRecords',
        }),
      ]),
    );
  });

  it('drag-many.json retains the group when the two gestures fit inside the double-click window', async () => {
    const script = readScript('drag-many.json');
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    try {
      await expect(
        runScenario({ scene: script.scene, script }),
      ).resolves.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            script: 'drag-many',
            phase: 'warm',
            metric: 'deltaRecords',
          }),
        ]),
      );
    } finally {
      now.mockRestore();
    }
  });

  /**
   * Runs `resize.json` for real — the one script this suite executes end to end (see the
   * top-of-file comment). Nonzero deltaBytes/deltaRecords on BOTH cold and warm is the
   * assertion that matters: it catches a `warm` phase whose re-grab silently no-ops, which
   * produces a present, `unavailable: false`, zero-value record that a phase-presence check
   * alone misses.
   */
  it('resize.json: every step runs, and neither cold nor warm silently no-ops', async () => {
    const script = readScript('resize.json');
    const results = await runScenario({ scene: script.scene, script });

    for (const phase of ['setup', 'cold', 'warm', 'idle']) {
      const inPhase = results.filter((r) => r.phase === phase);
      expect(
        inPhase.length,
        `expected a "${phase}" phase in the result`,
      ).toBeGreaterThan(0);
    }

    for (const phase of ['cold', 'warm']) {
      for (const metric of ['deltaBytes', 'deltaRecords'] as const) {
        const record = results.find(
          (r) => r.phase === phase && r.metric === metric,
        );
        if (!record) throw new Error(`missing ${phase}.${metric} record`);
        expect(record.unavailable, `${phase}.${metric} unavailable`).toBe(
          false,
        );
        if (record.unavailable) continue; // unreachable after the assertion above — narrows `value` below
        expect(record.value, `${phase}.${metric} value`).toBeGreaterThan(0);
      }
    }
  });
});

/** Renders the comment of the paired timing run: two sides measured on one runner. */
import type { DragReleaseTiming } from '../metrics/result';

/** Never a substring of `COMMENT_MARKER`, nor the reverse: two separate comments. */
export const TIMING_MARKER = '<!-- perf-timing-bot -->';

export interface TimingRun {
  timing: {
    script: string;
    scene: string;
    iterations: number;
    meanMs: number;
  }[];
  releaseTiming: DragReleaseTiming[];
}

const ms = (value: number): string => String(Math.round(value * 1000) / 1000);

/** Rows are joined by name, never by index: the sides are separate checkouts, so their
 *  catalogues can differ. */
export function renderTimingComment(base: TimingRun, head: TimingRun): string {
  const runs = (base.timing[0] ?? head.timing[0])?.iterations ?? 0;
  const timing = base.timing.map((before) => {
    const after = head.timing.find(
      (r) => r.script === before.script && r.scene === before.scene,
    );
    return `| ${before.script} · ${before.scene} | ${ms(before.meanMs)} | ${after ? ms(after.meanMs) : 'not measured'} |`;
  });
  const releases = head.releaseTiming.map((after) => {
    const before = base.releaseTiming.find(
      (r) =>
        r.script === after.script &&
        r.scene === after.scene &&
        r.phase === after.phase,
    );
    const shown = !before
      ? 'not measured'
      : before.selectedCount !== after.selectedCount
        ? 'not comparable'
        : ms(before.elapsedMs);
    return `| ${after.scene} · ${after.phase} | ${after.selectedCount} | ${shown} | ${ms(after.elapsedMs)} |`;
  });

  return [
    TIMING_MARKER,
    '',
    '## Paired A/B timing (base vs head, this runner only)',
    '',
    '<details>',
    `<summary>Timing (${runs} runs per script and revision)</summary>`,
    '',
    `Each script ran **${runs} times on the base revision and ${runs} times on the head revision**. Values below are the arithmetic mean for one run. Timings are informational and do not gate the PR.`,
    '',
    '| Script · scene | Base mean ms/run | Head mean ms/run |',
    '| --- | --- | --- |',
    ...timing,
    '',
    '</details>',
    '',
    '### 10k drag release (one release per phase and revision)',
    '',
    'From pointerup through Yjs commit and deferred editor frames settling. Excludes React panels, GPU, IPC, persistence and network transport. Informational; no time-budget gate. Older harnesses without release timing report not measured.',
    '',
    '| Scene · phase | Selected | Base release ms | Head release ms |',
    '| --- | ---: | ---: | ---: |',
    ...releases,
    '',
  ].join('\n');
}

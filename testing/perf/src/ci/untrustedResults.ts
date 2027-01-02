/**
 * Reads what a fork's run measured. The fork's own code wrote these files, so they are data
 * from a stranger: only names this checkout knows and plain numbers get through, and every
 * record is built again from them. No string of the file is ever handed on, so whatever is
 * rendered from the returned records holds only text of this repository.
 */
import {
  METRIC_UNITS,
  PERF_METRICS,
  type DragReleaseTiming,
  type PerfMetric,
  type PerfResult,
} from '../metrics/result';
import { METRIC_LABELS } from '../metrics/labels';
import { SCENE_MANIFEST } from '../scene/sceneManifest';
import { listScriptIds, loadScriptFile } from '../script/scriptCatalog';
import { PERF_HARNESS_VERSION } from '../version';
import type { TimingRun } from './timingComment';

/** About seven times a full run today (560 KB). */
export const MAX_RESULT_BYTES = 4 * 1024 * 1024;

/** Far above any count, byte total or duration a run can have. */
const MAX_VALUE = 1e12;

/** The file does not hold what this harness writes. Messages name the place, never the content. */
export class UntrustedResultsError extends Error {}

function refuse(what: string): never {
  throw new UntrustedResultsError(what);
}

function asRecord(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    refuse(`${where} is not an object`);
  return value as Record<string, unknown>;
}

function parseObject(text: string): Record<string, unknown> {
  if (Buffer.byteLength(text) > MAX_RESULT_BYTES) refuse('the file is too big');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    refuse('the file is not JSON');
  }
  return asRecord(raw, 'the file');
}

/** The known name equal to `value`: the caller goes on with ours, not with the file's. */
function knownName<T extends string>(
  value: unknown,
  known: Iterable<T>,
  where: string,
): T {
  for (const name of known) if (name === value) return name;
  refuse(`${where} is not a known name`);
}

function measuredNumber(value: unknown, where: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > MAX_VALUE
  )
    refuse(`${where} is not a number in range`);
  return value;
}

function wholeNumber(value: unknown, where: string): number {
  const number = measuredNumber(value, where);
  if (!Number.isInteger(number)) refuse(`${where} is not a whole number`);
  return number;
}

/** Every phase each committed script can report. */
function knownPhases(): Map<string, Set<string>> {
  return new Map(
    listScriptIds().map((id) => {
      const script = loadScriptFile(id);
      const phases = new Set(script.steps.map((step) => step.phase));
      if (script.openPhase) phases.add(script.openPhase);
      for (const step of script.steps)
        if (step.kind === 'pointer' && step.releasePhase)
          phases.add(step.releasePhase);
      return [id, phases];
    }),
  );
}

function readRows<T>(
  value: unknown,
  where: string,
  keyOf: (row: T) => string,
  read: (row: Record<string, unknown>, where: string) => T,
): T[] {
  if (!Array.isArray(value)) refuse(`${where} is not a list`);
  const seen = new Set<string>();
  return value.map((entry, index) => {
    const at = `${where}[${index}]`;
    const row = read(asRecord(entry, at), at);
    const key = keyOf(row);
    if (seen.has(key)) refuse(`${at} repeats an earlier record`);
    seen.add(key);
    return row;
  });
}

/** The counters of one run: the harness's `--json` output. */
export function readUntrustedResults(text: string): PerfResult[] {
  const file = parseObject(text);
  if (file.target !== 'node-headless') refuse('target is not a known name');
  if (file.harnessVersion !== PERF_HARNESS_VERSION)
    refuse('the harness version is not the one of this checkout');

  const phases = knownPhases();
  const scenes = Object.keys(SCENE_MANIFEST);
  const results = readRows<PerfResult>(
    file.results,
    'results',
    (r) => [r.scene, r.script, r.phase, r.metric].join('|'),
    (row, at) => {
      const script = knownName(row.script, phases.keys(), `${at}.script`);
      const metric: PerfMetric = knownName(
        row.metric,
        PERF_METRICS,
        `${at}.metric`,
      );
      const common = {
        target: 'node-headless',
        scene: knownName(row.scene, scenes, `${at}.scene`),
        script,
        phase: knownName(row.phase, phases.get(script)!, `${at}.phase`),
        metric,
        label: METRIC_LABELS[metric],
        unit: METRIC_UNITS[metric],
        lowerIsBetter: true,
      } as const;
      if (row.unavailable === true) {
        if (row.value !== null) refuse(`${at} is unavailable and has a value`);
        return {
          ...common,
          value: null,
          unavailable: true,
          reason: 'not measured in this run',
        };
      }
      if (row.unavailable !== false)
        refuse(`${at}.unavailable is not true or false`);
      return {
        ...common,
        value: wholeNumber(row.value, `${at}.value`),
        unavailable: false,
      };
    },
  );
  if (results.length === 0) refuse('results is empty');
  return results;
}

/** One side of the paired timing run. A harness from before a field reports nothing for it. */
export function readUntrustedTiming(text: string): TimingRun {
  const file = parseObject(text);
  const phases = knownPhases();
  const scenes = Object.keys(SCENE_MANIFEST);
  const names = (row: Record<string, unknown>, at: string) => ({
    script: knownName(row.script, phases.keys(), `${at}.script`),
    scene: knownName(row.scene, scenes, `${at}.scene`),
  });
  return {
    timing: readRows(
      file.timing ?? [],
      'timing',
      (r) => [r.script, r.scene].join('|'),
      (row, at) => ({
        ...names(row, at),
        iterations: wholeNumber(row.iterations, `${at}.iterations`),
        meanMs: measuredNumber(row.meanMs, `${at}.meanMs`),
      }),
    ),
    releaseTiming: readRows<DragReleaseTiming>(
      file.releaseTiming ?? [],
      'releaseTiming',
      (r) => [r.script, r.scene, r.phase].join('|'),
      (row, at) => {
        const { script, scene } = names(row, at);
        return {
          script,
          scene,
          phase: knownName(row.phase, phases.get(script)!, `${at}.phase`),
          selectedCount: wholeNumber(row.selectedCount, `${at}.selectedCount`),
          elapsedMs: measuredNumber(row.elapsedMs, `${at}.elapsedMs`),
        };
      },
    ),
  };
}

/** The commit of the base branch a run was merged with: one of `history`, or `null`. */
export function readMeasuredBase(
  text: string,
  history: readonly string[],
): string | null {
  const claimed = text.slice(0, 64).trim();
  return history.find((sha) => sha === claimed) ?? null;
}

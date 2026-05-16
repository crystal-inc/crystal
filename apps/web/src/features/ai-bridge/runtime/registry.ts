/**
 * Experiment registry: keeps track of available experiments (provided by @repo/ai)
 * and active experiment runs (per-runId state).
 */

export type ExperimentFn = () => Promise<unknown>;
export type ExperimentLoader = () => Promise<{ default: ExperimentFn }>;
export type ExperimentMap = Record<string, ExperimentLoader>;

export interface ActiveRun {
  runId: string;
  name: string;
  controller: AbortController;
  promise: Promise<void>;
  startedAt: number;
}

let experiments: ExperimentMap = {};
const active = new Map<string, ActiveRun>();

export function setExperiments(map: ExperimentMap): void {
  experiments = { ...map };
}

export function listExperiments(): string[] {
  return Object.keys(experiments);
}

export function getExperiment(name: string): ExperimentLoader | undefined {
  return experiments[name];
}

export function trackRun(run: ActiveRun): void {
  active.set(run.runId, run);
}

export function untrackRun(runId: string): void {
  active.delete(runId);
}

export function listActiveRuns(): readonly ActiveRun[] {
  return [...active.values()];
}

export function findActiveByName(name: string): ActiveRun[] {
  return [...active.values()].filter((r) => r.name === name);
}

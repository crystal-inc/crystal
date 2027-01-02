export function quantile7(values: readonly number[], p: number): number | null;
export function seededRandom(seed: number): () => number;
export interface BootstrapInterval {
  estimate: number | null;
  lower: number | null;
  upper: number | null;
  reps: number;
  seed: number;
}
export function clusterBootstrap(
  a: readonly (readonly number[])[],
  b: readonly (readonly number[])[],
  statistic: (a: number[], b: number[]) => number | null,
  options?: { reps?: number; seed?: number; level?: number },
): BootstrapInterval;
export function deltaQuantile(
  p: number,
): (a: readonly number[], b: readonly number[]) => number | null;
export function staleFramesPerInput(
  inputs: readonly {
    inputSeq: number;
    frameId: number;
    latestNativeInputMs: number;
  }[],
  presentations: readonly {
    frameId: number;
    presentedAtMs: number;
    containedInputSeq?: number;
  }[],
): number[] | null;
export function presentationSummary(presentation?: unknown): {
  coverage?: string;
  demand: Record<string, number>;
  counts: number[] | null;
};
export const THRESHOLDS: Readonly<Record<string, unknown>>;
export const EXIT: {
  readonly pass: 0;
  readonly threshold: 1;
  readonly invalid: 2;
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function turnSample(step: any, mutation: any): Record<string, unknown>;
export interface ProtocolVerdict {
  seed: number;
  reps: number;
  processes: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  comparisons: any[];
  invalid: string[];
  failed: string[];
  exitCode: 0 | 1 | 2;
}
export function evaluateProtocol(
  report: unknown,
  options?: { reps?: number },
): ProtocolVerdict;

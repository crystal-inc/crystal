/** Wire/schema version of the emitted result records. */
export const PERF_HARNESS_VERSION = 1;

export { runScenario } from './metrics/collect';
export { PERF_METRICS, METRIC_UNITS, type PerfMetric, type PerfUnit, type PerfResult } from './metrics/result';
export { METRIC_LABELS } from './metrics/labels';
export { SCRIPT_LABELS } from './script/scriptLabels';
export {
  allowedBand,
  evaluateScalingSeries,
  loadScalingGates,
  runScalingGate,
  sumMetricAcrossPhases,
  type ComplexityClass,
  type ScalingGate,
  type ScalingGateVerdict,
  type ScalingPoint,
  type ScalingRatioCheck,
} from './gates/scaling';

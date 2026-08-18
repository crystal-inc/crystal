// packages/renderer/src/render-core/latency/index.ts
//
// Input→paint latency: the delay between a real pointer input and the frame
// whose PIXELS show it. Off unless a profiler arms it.
export {
  DEFAULT_PIXEL_LATTICE,
  EMPTY_INPUT_LATENCY_READOUT,
  INPUT_GESTURES,
  NO_LATENCY_SAMPLES,
  UNREADABLE,
  buildPixelLattice,
  countChangedPoints,
  samplePixelSignature,
  summariseInputLatency,
  type GestureLatencyReadout,
  type InputGesture,
  type InputLatencyReadout,
  type InputLatencySample,
  type PixelConfirmedLatency,
  type PixelLatticeOptions,
  type PixelPoint,
  type PixelSignature,
  type SurfaceSize,
  type SyncPixelSampler,
  type UnconfirmedLatency,
  type UnconfirmedReason,
} from './inputLatency';
export {
  InputLatencyProbe,
  type InputLatencyProbeOptions,
  type LatencyFrameInput,
} from './InputLatencyProbe';
export {
  getInputLatencyProbe,
  inputTimestamp,
  installInputLatencyProbe,
  markInputLatency,
} from './activeInputLatencyProbe';

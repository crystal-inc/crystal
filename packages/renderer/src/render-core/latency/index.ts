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
  type ConfirmedInputLatency,
  type InputGesture,
  type InputLatencyConfirmation,
  type InputLatencyReadout,
  type InputLatencySample,
  type InputVisualIdentity,
  type PresentedVisualIdentity,
  type PixelConfirmedLatency,
  type PixelLatticeOptions,
  type PixelPoint,
  type PixelSignature,
  type SurfaceSize,
  type SyncPixelSampler,
  type UnconfirmedLatency,
  type UnconfirmedReason,
  type UnresolvedInputLatency,
  type UnresolvedInputLatencyKind,
} from './inputLatency';
export {
  InputLatencyProbe,
  type InputLatencyProbeOptions,
  type LatencyFrameInput,
} from './InputLatencyProbe';
export {
  getInputLatencyProbe,
  getInputLatencyProbeForHost,
  getInputLatencyHostPixelReadbackCapability,
  inputTimestamp,
  installInputLatencyProbe,
  markInputLatency,
  observeInputLatencyPointer,
  registerInputLatencyHostPixelReadbackCapability,
  reserveInputLatency,
  cancelInputLatency,
  setInputLatencyHostPresentedFrameSupport,
  type InputLatencyEventReservation,
  type InputLatencyHostPixelReadbackCapability,
  type InputVisualState,
} from './activeInputLatencyProbe';

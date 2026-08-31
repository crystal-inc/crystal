// packages/renderer/src/render-core/gpu/index.ts
//
// GPU timing for the web host: a real measurement where the browser exposes
// `EXT_disjoint_timer_query_webgl2`, and a labelled upper bound where it does
// not. Off unless a session asks for it.
export {
  GPU_TIMING_DESCRIPTORS,
  type BoundedGpuFrameTiming,
  type GpuFrameTiming,
  type GpuTimingDescriptor,
  type GpuTimingMethod,
  type GpuTimingState,
  type GpuTimingUnavailableReason,
  type MeasuredGpuFrameTiming,
} from './gpuFrameTiming';
export {
  createGpuTimingChannel,
  type GpuTimingChannel,
  type GpuTimingChannelOptions,
  type GpuTimingProbe,
  type GpuTimingReader,
  type NowMs,
} from './GpuTimingChannel';
export {
  GPU_TIMING_OPT_IN_KEY,
  readGpuTimingOptIn,
  type OptInStorage,
} from './gpuTimingOptIn';
export {
  TIMER_QUERY_EXTENSION,
  consumeDisjoint,
  resolveTimerQueryExtension,
  type TimerQueryContext,
  type TimerQueryExtension,
  type TimerQueryHandle,
} from './webglTimerQuery';

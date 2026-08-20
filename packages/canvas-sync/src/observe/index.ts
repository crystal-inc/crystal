export { CARRIED_PROPERTY_ALIASES, STRUCTURAL_ALIASES } from './carriedPropertyAliases';
export {
  absorbChanges,
  materializeFile,
  noteWrite,
  patchMirror,
  planFileRead,
  replaceMirror,
  type AppliedOperation,
  type AppliedPageOperation,
  type FileMirror,
  type FileReader,
  type FileReadPlan,
  type MirrorUpdate,
  type NodeRead,
  type ObservedChange,
} from './fileMirror';
export {
  createGestureWindow,
  createLiveTicker,
  FOREIGN_GESTURE_QUIET_MS,
  LIVE_TICK_INTERVAL_MS,
  type GestureTimer,
  type GestureTimers,
  type GestureWindow,
  type GestureWindowOptions,
  type LiveTicker,
} from './gestureWindow';

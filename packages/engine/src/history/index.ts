/**
 * `@repo/engine/history`: the store-agnostic vocabulary of document history
 * (entities, property / lifecycle / text steps, the {@link HistoryTarget}
 * port) and the Yjs store's implementation of it.
 */
export * from './types';
export {
  attachYjsHistoryRecorder,
  captureYjsTransaction,
  copyDeleteSet,
  mergeYjsTextChanges,
  onHistoryCollected,
  YjsHistoryTarget,
  type YjsHistoryRecorderOptions,
  type YjsHistoryRoots,
} from '../crdt/yjsHistory';

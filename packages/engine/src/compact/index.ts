/**
 * `@repo/engine/compact` — the client core of the compact document model
 * (stage S4): a {@link CompactDocument} holding the committed, server-ordered
 * state plus this client's pending batches, the {@link CompactSceneGraph}
 * that implements the scene-graph contract over it, its native history
 * target, and the node codec shared with the Yjs → compact migration.
 *
 * Not wired into production yet: `WorkspaceDoc` still uses the Yjs graph.
 */
export {
  CompactDocument,
  entityKey,
  jsonEqual,
  TEXT_JOURNAL_KEY,
  type CompactDocumentOptions,
  type CompactOutbox,
  type DocumentChange,
  type DocumentChangeListener,
  type EntityChange,
  type JournalEntry,
} from './CompactDocument';
export { CompactSceneGraph, type CompactSceneGraphOptions } from './CompactSceneGraph';
export { CompactTextBodies, type CompactTextBodyHost } from './CompactTextBodies';
export {
  attachCompactHistoryRecorder,
  compactHistorySteps,
  CompactHistoryTarget,
  TEXT_BODY_SEGMENT,
  type CompactHistoryRecorderOptions,
} from './compactHistory';
export {
  COMPACT_COLLECTIONS,
  COMPACT_NESTED_MAPS,
  compactPropsOfYNode,
  CompactNodeCodecError,
  entryKey,
  itemKey,
  nestedMemberOf,
  presentKey,
  ROW_ID,
  type CompactNodeProps,
} from './nodeCodec';
export { COMPACT_META_ENTITY, CompactTokenMirror, type CompactTokenMirrorOptions } from './CompactTokenMirror';

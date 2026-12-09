export * from './types';
export { DOCUMENT_OPS_LIMITS } from './limits';
export {
  OWNER_RULES,
  REQUIRED_PROPS,
  SYS_NAME,
  SYS_PLACEMENT,
  SYS_TOMBSTONE,
  SYS_TYPE,
  TOKEN_SET_ID,
  TOKEN_THEME_GROUP_ID,
  type OwnerRule,
} from './keys';
export {
  CompactDocumentState,
  compareClocks,
  inheritsDeletion,
  isDeleted,
  isTombstoned,
  ownerOf,
  placementParentKind,
  readPlacement,
  type Cell,
  type Clock,
  type DocumentView,
  type EntityRecord,
  type TextUpdate,
} from './state';
export {
  applyOps,
  checkJsonValue,
  replayBatch,
  validateBatch,
  type DocumentOpsPolicy,
} from './applyOps';
export {
  COMPACT_SNAPSHOT_VERSION,
  CompactSnapshotError,
  compactSnapshotVersion,
  decodeBatch,
  decodeSnapshot,
  encodeBatch,
  encodeSnapshot,
  isCompactSnapshot,
  openSnapshot,
} from './codec';
export type { EncodeSnapshotOptions, SnapshotReader } from './snapshot/v2';
/** CDS1 encoder — for compatibility tests and measurement only; new snapshots are CDS2. */
export { encodeSnapshotV1 } from './snapshot/v1';
export { decodeBase64, encodeBase64 } from './base64';

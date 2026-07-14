/**
 * Public barrel for `@repo/workspace`. Only types + stateful classes that
 * consumers (`apps/web`, renderer adapter) talk to. Internal helpers
 * (transact, sceneKeys, sceneShadow, variableShadow, variableKeys) stay
 * package-private.
 */

// SceneGraph and its observer/transact plumbing live in `@repo/engine/scene`
// — workspace re-exports them so the existing `@repo/workspace` import
// surface stays stable for downstream consumers.
export {
  SceneGraph,
  transact,
  type NodeListener,
  type ChildrenListener,
  type StructureListener,
  type AllListener,
  type LocalOrigin,
  type LocalOriginKind,
  type NodeLifecycleHooks,
} from '@repo/engine/scene';

export type { UserId } from './types';

export {
  WorkspaceDoc,
  workspaceDbName,
  type WorkspaceDocOptions,
  WorkspacePersistenceError,
  type WorkspacePersistenceFactory,
  type WorkspacePersistenceProvider,
  type CanvasBackground,
  type CanvasBackgroundPattern,
} from './doc/WorkspaceDoc';
export {
  CURRENT_WORKSPACE_STORE_VERSION,
  WorkspaceSchemaVersionError,
  VariableIdentityMigrationError,
  WorkspaceMigrationConcurrentModificationError,
  WorkspaceMigrationLimitError,
  type WorkspaceMigrationLimitKind,
} from './migrations/variableIdentityV2';
export { WorkspacePage } from './doc/WorkspacePage';
export { ValueSourceIndex, type BoundNodeRef } from './indexes/ValueSourceIndex';
export { ComponentRegistry } from './indexes/ComponentRegistry';
export {
  Undo,
  UNDO_STACK_LIMIT,
  type UndoEvent,
  type UndoEventHandler,
  type UndoEventType,
  type UndoStackItem,
} from './undo/Undo';
export { Persistence } from './persistence/Persistence';
export {
  createWorkspaceIndex,
  type WorkspaceIndex,
  type WorkspaceIndexEntry,
} from './doc/WorkspaceIndex';
export { AtomicError } from './atomic/AtomicError';
export { atomicWithStackItemMeta } from './atomic/atomicWithStackItemMeta';
export {
  propagateValueSources,
  propagateAllValueSources,
  renameVariableWithConsumers,
  renameVariablesWithConsumersBatch,
  type VariableConsumersBatchRenameInput,
  type VariableConsumersBatchRenameResult,
} from './operations/values';

/**
 * Public barrel for `@repo/workspace`. Only types + stateful classes that
 * consumers (`apps/web`, renderer adapter) talk to. Internal helpers
 * (transact, sceneKeys, sceneShadow, variableShadow, variableKeys) stay
 * package-private.
 */

export { SceneGraph } from './scene/SceneGraph';
export type {
  NodeListener,
  ChildrenListener,
  StructureListener,
  AllListener,
} from './scene/SceneGraph';
export { VariableStore } from './variables/VariableStore';
export {
  WorkspaceDoc,
  workspaceDbName,
  type WorkspaceDocOptions,
  type CanvasBackground,
  type CanvasBackgroundPattern,
} from './doc/WorkspaceDoc';
export { WorkspacePage } from './doc/WorkspacePage';
export { VariableBindingIndex, type BoundNodeRef } from './indexes/BindingIndex';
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
export { transact } from './transact/transact';
export type { LocalOrigin, LocalOriginKind } from './transact/transact';
export type { NodeLifecycleHooks } from './hooks/NodeLifecycleHooks';

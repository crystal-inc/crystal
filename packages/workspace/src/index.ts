/**
 * Public barrel for `@repo/workspace`. Only types + stateful classes that
 * consumers (`apps/web`, renderer adapter) talk to. Internal helpers
 * (transact, sceneKeys, sceneShadow, variableShadow, variableKeys) stay
 * package-private.
 */

export { SceneGraph } from './SceneGraph';
export type {
  NodeListener,
  ChildrenListener,
  StructureListener,
  AllListener,
} from './SceneGraph';
export { VariableStore } from './VariableStore';
export {
  WorkspaceDoc,
  workspaceDbName,
  type WorkspaceDocOptions,
  type CanvasBackground,
  type CanvasBackgroundPattern,
} from './WorkspaceDoc';
export { WorkspacePage } from './WorkspacePage';
export { VariableBindingIndex, type BoundNodeRef } from './BindingIndex';
export { ComponentRegistry } from './ComponentRegistry';
export {
  Undo,
  UNDO_STACK_LIMIT,
  type UndoEvent,
  type UndoEventHandler,
  type UndoEventType,
  type UndoStackItem,
} from './Undo';
export { Persistence } from './Persistence';
export {
  createWorkspaceIndex,
  type WorkspaceIndex,
  type WorkspaceIndexEntry,
} from './WorkspaceIndex';
export { transact } from './transact';
export type { LocalOrigin, LocalOriginKind } from './transact';
export type { NodeLifecycleHooks } from './NodeLifecycleHooks';

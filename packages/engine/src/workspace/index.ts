export { Workspace, type WorkspacePage } from './Workspace';
export { ComponentRegistry } from './components/ComponentRegistry';
export { VariableBindingIndex, type BoundNodeRef } from './components/BindingIndex';
export { serializeWorkspace, hydrateWorkspace, hydrateWorkspaceFromLegacy } from './serialization';
export type {
  SerializedWorkspace,
  SerializedPage,
  WorkspaceMetadata,
  WorkspaceSettings,
  StorageAdapter,
  CanvasBackground,
  CanvasBackgroundPattern,
} from './types';
export type { NodeLifecycleHooks } from './hooks';
export { DEFAULT_CANVAS_BACKGROUND, DEFAULT_SETTINGS } from './defaults';

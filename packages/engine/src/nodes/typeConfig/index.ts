export {
  getHitTestConfig,
  getParentingConfig,
  getParentingConfigByType,
  getGeometryConfig,
  getAutoLayoutConfig,
  getCreationConfigByType,
  getEditingConfig,
  getEditingConfigByType,
  getComponentSystemConfig,
  getSelectionConfig,
  getCleanupConfig,
  shouldHideSelectionHandles,
  isInertContainer,
  isTextEditable,
  canAcceptChild,
  canAcceptChildInGraph,
} from './accessors';

export type { CleanupConfig, SelectionConfig, SelectionVisualState } from './types';

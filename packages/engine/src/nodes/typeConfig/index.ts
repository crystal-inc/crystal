export type {
  NodeTypeConfig,
  HitTestConfig,
  ParentingConfig,
  GeometryConfig,
  AutoLayoutConfig,
  CreationConfig,
  EditingConfig,
  ComponentConfig,
  ParentRequirement,
  ChildRule,
  ChildRuleContext,
} from './types';

export {
  getNodeConfig,
  getNodeConfigByType,
  getHitTestConfig,
  getParentingConfig,
  getGeometryConfig,
  getAutoLayoutConfig,
  getCreationConfig,
  getEditingConfig,
  getEditingConfigByType,
  getComponentConfig,
  isInertContainer,
  canAcceptChild,
} from './accessors';

export { NODE_TYPE_CONFIG } from './typeRegistry';
export {
  COMPONENT_CONFIG,
  INERT_COMPONENTS,
  PARENT_RESTRICTING_COMPONENTS,
  PARENT_REQUIRING_COMPONENTS,
} from './componentRegistry';

export {
  SceneGraph,
  type NodeListener,
  type ChildrenListener,
  type StructureListener,
  type AllListener,
} from './SceneGraph';
export {
  COLLECTION_KEYS,
  type AddNodeOptions,
  type SceneGraphLike,
  type CollectionKey,
  type CollectionItem,
} from './SceneGraphLike';
export type { NodeLifecycleHooks } from './NodeLifecycleHooks';
export type {
  ComponentIndexReader,
  ComponentLayerAddress,
  ComponentNodeAddress,
  ComponentVariantAddress,
} from './ComponentIndexReader';
export {
  resolveSceneTarget,
  type ResolvedSceneTarget,
  type ResolveSceneTargetInput,
} from './resolveSceneTarget';
export {
  resolveInstanceLayer,
  resolveInstanceTree,
  type ResolveInstanceTreeInput,
  type ResolvedClipRegion,
  type ResolvedInstanceTree,
} from './resolvedInstanceTree';
export {
  transact,
  type LocalOrigin,
  type LocalOriginKind,
} from '../crdt/transact';
export { rebuildShadow } from './shadow';
export { SceneSchemaError, type SceneSchemaIssue } from './errors';
// Key constants + fractional-index helpers — re-exported so `@repo/workspace`
// (VariableStore, catalog adapters, WorkspaceDoc) can share the same Y.Map
// conventions without reaching into engine internals via relative paths.
export * from './keys';
export {
  indexAfter,
  indexBefore,
  indexBetween,
  indicesBetween,
  compareIndices,
  sortedEntriesBySysIndex,
  sortedArrayEntriesBySysIndex,
} from '../crdt/FractionalIndex';
export { deepClone } from '../utils/clone';
export { shallowEqual } from '../utils/equality';
export { getOrCreateSet } from '../utils/collection';
export { hitTest } from './traversal';
export { getVisibleContentBounds } from './contentBounds';
export { findClickTarget } from './findClickTarget';
export {
  findFrameAtPoint,
  findDropTargetContainer,
  resolveDropPoint,
  filterToTopLevel,
  resolveStyleTargetIds,
} from './hierarchy';
export {
  getStyleTargetPolicy,
  supportsPerSideStroke,
  type StyleTargetGroupRoute,
  type StyleTargetPolicy,
  type StyleTargetProperty,
} from './styleTargetPolicy';
export {
  resolveChildrenIds,
  isInsideComponent,
  isInsideComponentByLookup,
  isValidInstanceParent,
  isComponentSetVariant,
  deepCloneSubtree,
  resolveComponentHitTarget,
  findEnclosingComponentSet,
  applyComponentSetWrap,
  getVariantsOf,
  hasMultipleVariants,
} from './componentHelpers';
export {
  variantValuesFor,
  resolveVariantId,
  resolveComponentPropertyValue,
  isChildVisibleInInstance,
  resolveTextOverride,
  resolveInstanceSwapTarget,
} from './componentProperties';
export {
  materializeInstanceCollectionOverride,
  resolveInstanceCollectionItems,
} from './instanceAppearance';
export { isInstanceSizedLike } from './instanceOverrides';
export { variantSizeToAdopt } from './variantSizeToAdopt';
export { getEditingNode, isTextEditingActive } from './editingState';
export { LocalScene, type NodeId } from './LocalScene';
export type {
  LocalSceneChange,
  LocalSceneChildEntry,
  LocalSceneChangeKind,
  LocalSceneComponentPatch,
  LocalSceneSize,
  LocalSceneView,
  OverlayOwner,
  OwnedLocalScene,
} from './LocalSceneView';
export {
  nodeSceneTarget,
  sceneTargetKey,
  type ComponentLayerId,
  type ComponentLayerPath,
  type SceneTarget,
  type SceneTargetKey,
} from './targets';
export {
  componentLayerId,
  establishVariantIdentityFromNames,
  generateComponentLayerId,
  generateVariantAxisId,
  variantAxisId,
  type InstanceOverridesComponent,
  type InstancePropertyOverride,
  type SerializedPropertyValue,
  type EstablishedVariantIdentity,
  type NamedVariantBoundaryValue,
  type VariantAxis,
  type VariantAxisId,
} from './componentIdentity';
export {
  getInstancePropertyOverride,
  instanceOverrideKey,
  isComponentLayerPathPrefix,
  listInstancePropertyOverridesAtPath,
  materializeInstancePropertyOverrides,
  normalizeInstancePropertyOverrides,
  normalizedInstanceOverridesHash,
  removeInstancePropertyOverride,
  setInstancePropertyOverride,
  type InstanceOverridePathScope,
} from './instanceOverrideStorage';
export {
  propertyOverrideValuesEqual,
  materializePropertyOverrideOnNode,
  propertyTargetKey,
  serializePropertyOverrideValue,
} from '../nodes/propertySchema/accessors';
export {
  instanceOverrideGroupKey,
  isInstanceRootOverrideProperty,
  listInstanceOverrideGroups,
  propertyOverrideGroup,
  removeInstancePropertyOverrideGroup,
  resetInstancePropertyOverrides,
  type InstanceOverrideGroup,
  type InstanceOverrideReset,
} from './instanceOverrideGroups';

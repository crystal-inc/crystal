export { inPaintOrder } from './inPaintOrder';
export { createSceneComponentCollector } from './sceneComponentReferences';
export {
  ComponentSwapDependencies,
  componentOwnerLookup,
} from './ComponentSwapDependencies';
export { mapInstanceTextRange } from './mapInstanceTextRange';
export { portableTextFillSources } from './textFillSourceHydration';
export { visitSceneHierarchy } from './visitSceneHierarchy';
export type {
  SceneChangeFact,
  SceneChangeSource,
  SceneChangeSourceKind,
  SceneChangeSourceClassifier,
  SceneCollectionKey,
  SceneTransactionProvenance,
} from './changeFacts';
export type { RecentNodeChange } from './RecentChanges';
export {
  SceneGraph,
  readNativeTransformWriteToken,
  matchesNativeTransformWriteToken,
  type NativeTransformWriteToken,
  type NodeListener,
  type ChildrenListener,
  type StructureListener,
  type AllListener,
  type SceneGraphBatchInfo,
  type SceneGraphCausalBatchInfo,
  type CausalAllListener,
} from './SceneGraph';
export {
  COLLECTION_KEYS,
  type AddNodeOptions,
  type SceneGraphLike,
  type SceneGraphCausalSubscription,
  type SceneGraphsByPage,
  type CollectionKey,
  type CollectionItem,
} from './SceneGraphLike';
export {
  nodeTextBody,
  textBodyAccess,
  type SceneTextBodyAccess,
} from './textBodyAccess';
export {
  TEXT_BODY_FRAGMENT,
  TEXT_BODY_MIGRATION_ORIGIN,
  TextBodyStore,
  convertLegacyTextBody,
  copyTextBodyCarrier,
  createTextBodyCarrier,
  isTextBodyCarrier,
  isTextBodyEntry,
  nodeMapTextBody,
  nodeTextBodyCarrier,
  textBodyChangeOfUpdate,
  textBodyStoreFor,
  type TextBodyCarrier,
  type TextBodyChange,
} from './textBodyStore';
export type { NodeLifecycleHooks } from './NodeLifecycleHooks';
export {
  componentIndexChangeInstances,
  componentNodeAddressKey,
  isComponentIndexChangeSource,
  type ComponentIndexChange,
  type ComponentIndexChangeSource,
  type ComponentIndexReader,
  type ComponentLayerAddress,
  type ComponentNodeAddress,
  type ComponentSourceScene,
  type ResolvedComponentSet,
  type ComponentVariantAddress,
} from './ComponentIndexReader';
export {
  resolveSceneTarget,
  resolveSceneTargets,
  textRangeReferenceForTarget,
  type ResolvedSceneTarget,
  type ResolveSceneTargetInput,
  type ResolveSceneTargetsInput,
} from './resolveSceneTarget';
export { InstanceTreeHierarchy } from './InstanceTreeHierarchy';
export { VariantLayerIndex } from './VariantLayerIndex';
export { createInstanceClipTest } from './instanceClipTest';
export { instanceContentAffine } from './instanceContentAffine';
export { isComponentSourcePlacementChange } from './componentSourcePlacement';
export {
  resolveEffectiveInstanceRoot,
  createInstanceTreeWorkBudget,
  instanceTreeWorkLimitForPage,
  createPageInstanceTreeWorkBudget,
  createInstanceLayerLookup,
  resolveInstanceLayer,
  resolveInstanceTree,
  resolveInstanceTreeResult,
  type ResolveInstanceTreeInput,
  type InstanceOccurrence,
  type InstanceOccurrenceLayer,
  type InstanceTreeWorkBudget,
  type ResolveInstanceTreeResult,
  type KeptLayerOverrides,
  type KeyedResolvedInstanceTree,
  type ResolvedClipLink,
  type ResolvedClipRegion,
  type ResolvedInstanceLayerTarget,
  type ResolvedInstanceTree,
} from './resolvedInstanceTree';
export {
  InstanceTreeMemo,
  type InstanceTreeGraph,
  readStillInstances,
  type InstanceTreeMemoPass,
  type OccurrenceLayoutProjector,
} from './instanceTreeMemo';
export {
  transact,
  installLocalMutationGuard,
  assertLocalMutationAllowed,
  runLocalMutationRollback,
  LocalMutationDeniedError,
  type LocalOrigin,
  type LocalOriginKind,
} from '../crdt/transact';
export {
  projectParentLinks,
  projectParentLinksInSteps,
} from './hierarchyProjection';
export { rebuildShadow } from './shadow';
export { SceneSchemaError, type SceneSchemaIssue } from './errors';
// Key constants + fractional-index helpers: re-exported so `@repo/workspace`
// (TokenStore, catalog adapters, WorkspaceDoc) can share the same Y.Map
// conventions without reaching into engine internals via relative paths.
export * from './keys';
export {
  readHierarchyIndex,
  readHierarchyParent,
  readHierarchyPlacement,
  writeHierarchyPlacement,
  type RawHierarchyPlacement,
  type StoredHierarchyPlacement,
} from './hierarchyPlacement';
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
export { collectionItemIndexByIdentity } from './collectionItemIdentity';
export { mintCollectionItemId } from './collectionItems';
export { hitTest, nodeHitDistance, type EffectiveNodeBox } from './traversal';
export {
  instanceLayersLockedOnCanvas,
  isLockedOnCanvas,
  isTargetLockedOnCanvas,
} from './canvasLock';
export {
  distanceToPlacedBox,
  nodeClipContainsPoint,
  nodeBoxDistance,
  nodeHitContour,
  nodeShapeDistance,
  onNodeOutlineBand,
  type LocalBox,
  type NodeHitContour,
} from './shapeHit';
export { getFramingBounds, getVisibleContentBounds } from './contentBounds';
export { getPrimaryContent, type PrimaryContent } from './primaryContent';
export { isRootSelectionContainer } from './selectionScope';
export {
  findClickTarget,
  resolveClickTarget,
  type ClickTarget,
} from './findClickTarget';
export {
  findInsertionTarget,
  type InsertionTargetQuery,
  filterToTopLevel,
  filterSceneTargetsToTopLevel,
  filterMappedSceneTargetsToTopLevel,
  collectTopLevelSceneTargets,
  sceneTargetParent,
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
  isInComponentDefinitionByLookup,
  isComponentSetVariant,
  deepCloneSubtree,
  deepCloneForest,
  resolveComponentHitTarget,
  findEnclosingComponentSet,
  applyComponentSetWrap,
  getVariantsOf,
  hasMultipleVariants,
  autoFitInset,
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
  axesOfVariantValues,
  readVariantProperties,
  type VariantProperties,
  type VariantValues,
} from './variantProperties';
export {
  materializeInstanceCollectionOverride,
  resolveEffectiveInstanceBody,
  resolveInstanceAppearanceWrapper,
  resolveInstanceCollectionItems,
  resolveInstanceCollectionItemsFromSource,
  resolveInstanceCollectionSource,
} from './instanceAppearance';
export { instanceOwnsSize, variantSizeToAdopt } from './variantSizeToAdopt';
export { getEditingNode, isTextEditingActive } from './editingState';
export { LocalScene, type NodeId } from './LocalScene';
export type {
  LocalSceneChange,
  LocalSceneChildEntry,
  LocalSceneChangeKind,
  LocalSceneComponentPatch,
  LocalSceneSize,
  LocalSceneOwnerOptions,
  LocalSceneOwnerRole,
  LocalSceneReadOptions,
  LocalSceneView,
  OverlayOwner,
  OwnedLocalScene,
} from './LocalSceneView';
export {
  nodeSceneTarget,
  nodeSceneTargets,
  InstanceLayerKeyPath,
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
  INITIAL_VARIANT_VALUE,
  variantAxisId,
  type InstanceOverridesComponent,
  type InstancePropertyOverride,
  type SerializedPropertyValue,
  type EstablishedVariantIdentity,
  type NamedVariantBoundaryValue,
  type VariantAxis,
  type VariantAxisId,
  isVariantNamedAfterValues,
  variantNameFromValues,
} from './componentIdentity';
export {
  appliesToInstanceBody,
  componentLayerPathsEqual,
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

export {
  readNodePlacement,
  placementOfNode,
  type NodePlacement,
} from './nodePlacement';
export type { SceneChangeReader, SceneChanges } from './SceneChangeReader';

export { orderedSiblingNodes } from './orderedSiblingNodes';
export { hasUnpublishedTransactions } from '../crdt/yjsTransactions';

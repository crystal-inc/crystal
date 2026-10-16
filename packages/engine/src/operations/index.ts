export {
  assignNumberedNodeNames,
  isDefaultNodeName,
  withNumberedNodeNames,
  type NodeNameAssigner,
} from './assignNumberedNodeNames';
export { moveNodePreservingWorldPosition } from './moveNode';
export {
  wrapInContainer,
  prepareWrapInContainer,
  takePreparedFixedRootFlexSnapshot,
  type PreparedContainerWrap,
  type PreparedContainerWrapRead,
  type PreparedWrapTransform,
} from './wrapInContainer';
export { unwrapContainer } from './unwrapContainer';
export {
  hasCanonicalPreparedFixedRootFlexEnvironment,
  readFixedRootFlexLayoutFacts,
  type PreparedFixedRootFlexCommit,
} from './preparedFixedRootFlex';
export {
  combineNodesAsPath,
  flattenNodes,
  type PathCombineOperation,
} from './combineNodesAsPath';
export { pruneEmptyAncestors } from './pruneEmptyAncestors';
export {
  absorbOverlappingNodes,
  maybeAbsorbAfterPlace,
  prepareSiblingAbsorption,
} from './absorbOverlappingNodes';
export {
  prepareContainedSiblingCapture,
  resolveContainedSiblingCaptureActivation,
  type ContainedSiblingCaptureActivation,
} from './captureContainedSiblings';
export {
  applyPreparedSiblingReparent,
  applyReversibleSiblingReparent,
  prepareReversibleSiblingReparent,
  revertReversibleSiblingReparent,
  type PreparedSiblingReparent,
  type ReversibleSiblingReparent,
} from './reparentSiblings';
export { convertNodeType, canConvertNodeType } from './convertNodeType';
export { planContourEdit, type PlannedContourEdit } from './planContourEdit';
export { permitsInstanceRootLayoutOverride } from './instanceLayoutAuthority';
export { shouldCleanupNode, maybeCleanupNode } from './cleanup';
export {
  prepareDuplicateForest,
  PreparedDuplicateForest,
  type DuplicateForestFailure,
  type DuplicateForestPlacement,
  type DuplicateForestRoot,
  type DuplicateRootPlacement,
} from './duplicateNodes';
export {
  insertionPointAfter,
  insertionPointsAfter,
  type InsertionPoint,
} from './insertionPointAfter';
export {
  insertAtWorldPoint,
  type InsertAtWorldPointOptions,
} from './insertAtWorldPoint';
export {
  alignNodes,
  type AlignDelta,
  type AlignAxis,
  type AlignAnchor,
} from './alignNodes';
export { distributeNodes, type DistributeDelta } from './distributeNodes';
export {
  detachInstanceInPlace,
  materializeInstanceRoot,
  type DetachInstanceInput,
  type DetachInstanceFailure,
} from './detachInstance';
export {
  removeNodesPreservingComponentInstances,
  type RemoveNodesPreservingComponentInstancesInput,
} from './removeNodes';
export {
  createSetPropertyIntent,
  createSetStructureIntent,
  createSwitchComponentIntent,
  createSwitchVariantIntent,
  editIntentKey,
  type BindingEditIntent,
  type ClearBindingIntent,
  type ClearLayoutBindingIntent,
  type CollectionEditIntent,
  type EditIntent,
  type InsertCollectionItemIntent,
  type LayoutEditIntent,
  type LayoutPropertyTarget,
  type RemoveCollectionItemIntent,
  type ReplaceCollectionIntent,
  type SetBindingSourceIntent,
  type SetPropertyIntent,
  type SetStructureIntent,
  type StructurePropertyTarget,
  type SwitchComponentIntent,
  type SwitchVariantIntent,
  type UpdateCollectionItemIntent,
} from './editIntents';
export {
  planEditIntent,
  planEditIntents,
  EditIntentRejectedError,
  type EditIntentPlanningContext,
  type PlanEditIntentResult,
  type PlanEditIntentsResult,
  type PlannedPropertyWrite,
  type PlannedEditIntent,
} from './planEditIntent';
export {
  planInstanceSourceSwitch,
  planVariantSwitch,
  type PlannedInstanceSourceSwitchWrite,
  type PlannedVariantSwitchWrite,
  type PlanInstanceSourceSwitchInput,
  type PlanInstanceSourceSwitchResult,
  type PlanVariantSwitchInput,
  type PlanVariantSwitchResult,
} from './planVariantSwitch';
export {
  componentPatchEditIntents,
  type ComponentPatchIntentFailure,
  type ComponentPatchIntentResult,
} from './componentPatchIntents';

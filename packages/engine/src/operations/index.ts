export {
  assignNumberedNodeNames,
  isDefaultNodeName,
  withNumberedNodeNames,
  type NodeNameAssigner,
} from './assignNumberedNodeNames';
export { moveNodePreservingWorldPosition } from './moveNode';
export { fixFillOutsideAutoLayout } from './fixFillOutsideAutoLayout';
export { wrapInContainer } from './wrapInContainer';
export { unwrapContainer } from './unwrapContainer';
export {
  combineNodesAsPath,
  flattenNodes,
  type PathCombineOperation,
} from './combineNodesAsPath';
export { pruneEmptyAncestors } from './pruneEmptyAncestors';
export {
  absorbAfterPlacing,
  absorbOverlappingNodes,
  maybeAbsorbAfterPlace,
  prepareSiblingAbsorption,
  prepareSiblingAbsorptions,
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
export {
  componentSetsAround,
  type ComponentSetsAroundInput,
} from './componentSetsAround';
export { convertNodeType, canConvertNodeType } from './convertNodeType';
export {
  resizeContainerContents,
  type ResizeContainerContentsOptions,
} from './resizeContainerContents';
export { planContourEdit, type PlannedContourEdit } from './planContourEdit';
export { permitsInstanceRootLayoutOverride } from './instanceLayoutAuthority';
export { shouldCleanupNode, maybeCleanupNode } from './cleanup';
export {
  prepareDuplicateForest,
  prepareDuplicateForestSteps,
  PreparedDuplicateForest,
  type DuplicateForestFailure,
  type DuplicateForestWriter,
  type DuplicateForestWriteStart,
  type PrepareDuplicateForestResult,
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
  resolveWorldPointPlacement,
  type InsertAtWorldPointOptions,
} from './insertAtWorldPoint';
export {
  alignNodes,
  canAlignNodes,
  alignStatus,
  type AlignStatus,
  type AlignTarget,
  type AlignDelta,
  type AlignAxis,
  type AlignAnchor,
} from './alignNodes';
export {
  distributeNodes,
  canDistributeNodes,
  type DistributeDelta,
} from './distributeNodes';
export { resolveAlignmentSet } from './resolveAlignmentSet';
export {
  detachInstanceInPlace,
  materializeInstanceRoot,
  type DetachInstanceInput,
  type DetachInstanceFailure,
} from './detachInstance';
export {
  removeNodesPreservingComponentInstances,
  type RemoveNodesPreservingComponentInstancesInput,
  type RemoveNodesPreservingComponentInstancesResult,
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
export { repairComponentSet } from './repairComponentSet';
export { writeVariantProperties } from './writeVariantProperties';

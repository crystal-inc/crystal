export { moveNodePreservingWorldPosition } from './moveNode';
export { wrapInContainer } from './wrapInContainer';
export { unwrapContainer } from './unwrapContainer';
export { pruneEmptyAncestors } from './pruneEmptyAncestors';
export {
  absorbOverlappingNodes,
  applyPreparedSiblingAbsorption,
  applyReversibleSiblingAbsorption,
  maybeAbsorbAfterPlace,
  prepareReversibleSiblingAbsorption,
  prepareReversibleSiblingAbsorptionFromPlan,
  prepareSiblingAbsorption,
  revertReversibleSiblingAbsorption,
  type PreparedSiblingAbsorption,
  type ReversibleSiblingAbsorption,
} from './absorbOverlappingNodes';
export {
  applyReversibleContainedSiblingCapture,
  prepareContainedSiblingCapture,
  prepareReversibleContainedSiblingCapture,
  revertReversibleContainedSiblingCapture,
  type PreparedContainedSiblingCapture,
  type ReversibleContainedSiblingCapture,
} from './captureContainedSiblings';
export { convertNodeType, canConvertNodeType } from './convertNodeType';
export { shouldCleanupNode, maybeCleanupNode } from './cleanup';
export {
  addPreparedDuplicateNodes,
  duplicateNodes,
  prepareDuplicateNodes,
  type PreparedDuplicateNodes,
} from './duplicateNodes';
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

export { moveNodePreservingWorldPosition } from './moveNode';
export { wrapInContainer } from './wrapInContainer';
export { unwrapContainer } from './unwrapContainer';
export { pruneEmptyAncestors } from './pruneEmptyAncestors';
export {
  absorbOverlappingNodes,
  applyPreparedSiblingAbsorption,
  maybeAbsorbAfterPlace,
  prepareSiblingAbsorption,
  type PreparedSiblingAbsorption,
} from './absorbOverlappingNodes';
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
  type DetachInstanceFailure,
} from './detachInstance';
export { removeNodesPreservingComponentInstances } from './removeNodes';
export {
  createSetPropertyIntent,
  createSetStructureIntent,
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

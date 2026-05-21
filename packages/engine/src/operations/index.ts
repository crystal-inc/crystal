export { moveNodePreservingWorldPosition } from './moveNode';
export { wrapInContainer } from './wrapInContainer';
export { unwrapContainer } from './unwrapContainer';
export { absorbOverlappingNodes, maybeAbsorbAfterPlace } from './absorbOverlappingNodes';
export { convertNodeType, canConvertNodeType } from './convertNodeType';
export { duplicateNodes } from './duplicateNodes';
export { insertAtWorldPoint, type InsertAtWorldPointOptions } from './insertAtWorldPoint';
export { alignNodes, type AlignDelta, type AlignAxis, type AlignAnchor } from './alignNodes';
export { distributeNodes, type DistributeDelta } from './distributeNodes';

// Scene-mutation specifications (Operation discriminated union + Zod schema +
// LocalScene preview interpreter).
export type {
  Operation,
  NodeId,
  InsertNodeInput,
  InsertNodeAtPointInput,
  CreatePresetFrameInput,
  MoveNodeInput,
  WrapInContainerInput,
  UnwrapContainerInput,
  ApplyAutoLayoutInput,
  RemoveAutoLayoutInput,
  ToggleAutoLayoutInput,
  CreateComponentInput,
  CreateInstanceInput,
  ApplyVariableInput,
  ClearBindingInput,
  NodeLockInput,
  ConvertNodeTypeInput,
} from './types';
export { OperationSchema } from './schema';
export { applyOpToLocalScene } from './applyOpToLocalScene';

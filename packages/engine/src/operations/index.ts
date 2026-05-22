export { moveNodePreservingWorldPosition } from './moveNode';
export { wrapInContainer } from './wrapInContainer';
export { unwrapContainer } from './unwrapContainer';
export { absorbOverlappingNodes, maybeAbsorbAfterPlace } from './absorbOverlappingNodes';
export { convertNodeType, canConvertNodeType } from './convertNodeType';
export { duplicateNodes } from './duplicateNodes';
export { insertAtWorldPoint, type InsertAtWorldPointOptions } from './insertAtWorldPoint';
export { alignNodes, type AlignDelta, type AlignAxis, type AlignAnchor } from './alignNodes';
export { distributeNodes, type DistributeDelta } from './distributeNodes';

// Scene-mutation specifications (Operation discriminated union +
// LocalScene preview interpreter). Runtime validation (e.g. for untrusted
// LLM output) belongs at the trust boundary in the consuming package, not
// here — engine ships pure types and the interpreter only.
export type {
  Operation,
  OperationResult,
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
export { applyOpToLocalScene } from './applyOpToLocalScene';

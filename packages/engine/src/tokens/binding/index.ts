export {
  type BindingTarget,
  FLEX_ITEM_BOUND_BINDING_TARGETS,
  FLEX_LAYOUT_LENGTH_BINDING_TARGETS,
  bindingTargetKey,
  bindingTargetToPropertyTarget,
  propertyTargetToBindingTarget,
  parseBindingTargetKey,
  narrowBindingTarget,
} from './targets';
export {
  canBindToken,
  expectedTypeForTarget,
  resolveBindingEditDecision,
} from './scoping';
export {
  resolveNumericBindingSource,
  type ResolvedNumericBindingSource,
} from './resolveNumericBindingSource';
export {
  writeResolvedValue,
  resolveAndWriteSource,
  resolveBindingSourceLiteral,
  type ValueSourceWritePort,
} from './writeBack';
export {
  type ValueSourceWrite,
  valueSourceReferences,
  writeValueSourceEntry,
  writeValueSourceEntries,
  clearValueSourceEntry,
  clearValueSourceEntries,
} from './valueSourceEntries';
export {
  bindingTargetCollection,
  targetCollectionLocator,
  readCollection,
} from './collection';
export {
  TEXT_FIELD_SCHEMA,
  EXPECTED_TYPE_FOR_TEXT_FIELD,
  TYPOGRAPHY_FIELDS,
  type TextField,
} from './textFields';

export { readTextFillSource } from './textFillSources';

export {
  type BindingTarget,
  bindingTargetKey,
  bindingTargetToPropertyTarget,
  propertyTargetToBindingTarget,
  parseBindingTargetKey,
  narrowBindingTarget,
} from './targets';
export {
  canBindVariable,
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
  TEXT_FIELD_FOR_VARIABLE_TYPE,
  TYPOGRAPHY_FIELDS,
  type TextField,
} from './textFields';

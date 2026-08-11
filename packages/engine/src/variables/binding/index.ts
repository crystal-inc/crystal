export { type BindingTarget, bindingTargetKey, parseBindingTargetKey, narrowBindingTarget } from './targets';
export { canBindVariable, expectedTypeForTarget } from './scoping';
export {
  writeResolvedValue,
  resolveAndWriteSource,
  type ValueSourceWritePort,
} from './writeBack';
export {
  type ValueSourceWrite,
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

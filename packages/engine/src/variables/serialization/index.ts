export {
  serializeVariableValue,
  parseVariableValue,
  dtcgToInternalType,
  internalToDtcgType,
  COLOR_MODIFY_EXTENSION_KEY,
} from './valueCodec';
export {
  flattenDTCG,
  unflattenToJSON,
  serializeVariableStore,
  deserializeIntoVariableStore,
  type FlattenResult,
} from './storeCodec';

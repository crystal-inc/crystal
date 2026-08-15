export {
  propagateValueSources,
  propagateAllValueSources,
} from './propagateValueSources';
export {
  setPropertySource,
  type SetPropertySourceInput,
} from './setPropertySource';
export {
  createToken,
  type CreateTokenFailure,
  type CreateTokenInput,
  type CreateTokenResult,
} from './createToken';
export {
  renameVariableWithConsumers,
  renameVariablesWithConsumersBatch,
  type VariableConsumersBatchRenameInput,
  type VariableConsumersBatchRenameResult,
} from './renameConsumers';
export {
  collectNearestThemeOverrides,
  collectNearestThemeOverridesFromNodeLookup,
  getNodeAwareResolutionSnapshot,
  toPropertySourceTokenSnapshot,
  type NodeAwareResolutionOptions,
} from './effectiveTokenSnapshot';

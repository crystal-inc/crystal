import * as Y from 'yjs';
import { SET_VARIABLES, SYS_ID, SYS_INDEX, SYS_NAME, SYS_VERSION } from './keys';
import {
  assertExactPersistedRecordKeys,
  VariableDataValidationError,
} from './validation';

const TOKEN_SET_RECORD_KEYS = new Set([
  SYS_ID,
  SYS_NAME,
  SYS_VERSION,
  SYS_INDEX,
  SET_VARIABLES,
]);
const REQUIRED_TOKEN_SET_RECORD_KEYS = new Set([
  SYS_ID,
  SYS_NAME,
  SET_VARIABLES,
]);

export function readCanonicalTokenSetVariables(
  ySet: Y.Map<unknown>,
): Y.Map<Y.Map<unknown>> {
  assertExactPersistedRecordKeys(
    ySet,
    TOKEN_SET_RECORD_KEYS,
    REQUIRED_TOKEN_SET_RECORD_KEYS,
    'tokenSet',
  );
  const yVariables = ySet.get(SET_VARIABLES);
  if (!(yVariables instanceof Y.Map)) {
    throw new VariableDataValidationError({
      reason: 'InvalidRelation',
      field: 'tokenSet.tokens',
      value: String(yVariables),
    });
  }
  return yVariables as Y.Map<Y.Map<unknown>>;
}

import * as Y from 'yjs';
import { SET_TOKENS, SYS_ID, SYS_INDEX, SYS_NAME, SYS_VERSION } from './keys';
import {
  assertExactPersistedRecordKeys,
  TokenDataValidationError,
} from './validation';

const TOKEN_SET_RECORD_KEYS = new Set([
  SYS_ID,
  SYS_NAME,
  SYS_VERSION,
  SYS_INDEX,
  SET_TOKENS,
]);
const REQUIRED_TOKEN_SET_RECORD_KEYS = new Set([
  SYS_ID,
  SYS_NAME,
  SET_TOKENS,
]);

export function readCanonicalTokenSetTokens(
  ySet: Y.Map<unknown>,
): Y.Map<Y.Map<unknown>> {
  assertExactPersistedRecordKeys(
    ySet,
    TOKEN_SET_RECORD_KEYS,
    REQUIRED_TOKEN_SET_RECORD_KEYS,
    'tokenSet',
  );
  const yTokens = ySet.get(SET_TOKENS);
  if (!(yTokens instanceof Y.Map)) {
    throw new TokenDataValidationError({
      reason: 'InvalidRelation',
      field: 'tokenSet.tokens',
      value: String(yTokens),
    });
  }
  return yTokens as Y.Map<Y.Map<unknown>>;
}

/**
 * Y.Map → POJO rebuild for token sets / modes / collections.
 *
 * Token Sets hold a nested `tokens: Y.Map<tokenId, Y.Map>`; each Token is
 * stored with its path and plain JSON fields. Theme records use canonical
 * Theme / Theme Group field names and adapt into runtime types here.
 */

import type * as Y from 'yjs';
import { deepFreeze } from '@repo/shared';
import type {
  ThemeGroup,
  TokenId,
  MaterializedToken,
  MaterializedTokenSet,
  Theme,
} from './types';
import { persistentOrderedMapFrom } from '../collections/PersistentOrderedMap';
import {
  COLLECTION_MODE_IDS,
  MODE_GROUP,
  MODE_SELECTED_SETS,
  SYS_ID,
  SYS_NAME,
  SYS_VERSION,
} from './keys';
import { decodePersistedTokenRecord } from './persistedVariable';
import { isTokenSetStatus } from './preparedEntities';
import { prepareThemeGroup, prepareTheme } from './preparedEntities';
import {
  assertMatchingIdentityString,
  assertExactPersistedRecordKeys,
  assertValidEntityName,
  assertValidSetName,
  assertValidIdentityString,
  TokenDataValidationError,
} from './validation';
import { readCanonicalTokenSetTokens } from './persistedEntityValidation';

const MODE_RECORD_KEYS = new Set([
  SYS_ID,
  SYS_NAME,
  SYS_VERSION,
  MODE_GROUP,
  MODE_SELECTED_SETS,
]);
const COLLECTION_RECORD_KEYS = new Set([
  SYS_ID,
  SYS_NAME,
  SYS_VERSION,
  COLLECTION_MODE_IDS,
]);

export function rebuildSetShadow(
  ySet: Y.Map<unknown>,
  expectedId?: string,
): MaterializedTokenSet {
  const ySetVars = readCanonicalTokenSetTokens(ySet);
  const embeddedId = ySet.get(SYS_ID);
  if (expectedId === undefined) assertValidIdentityString(embeddedId, 'sets.id');
  else assertMatchingIdentityString(embeddedId, expectedId, 'sets.id');
  const setId = embeddedId;
  const name = ySet.get(SYS_NAME);
  assertValidSetName(name, 'sets.name');
  const tokens: Array<readonly [TokenId, ReturnType<typeof rebuildToken>]> = [];
  ySetVars.forEach((yVar, tokenId) => {
    tokens.push([tokenId as TokenId, rebuildToken(yVar, tokenId, setId)]);
  });
  return deepFreeze({
    id: setId,
    name,
    tokens: persistentOrderedMapFrom(tokens),
  });
}

function rebuildToken(
  yVar: Y.Map<unknown>,
  tokenId: string,
  setId: string,
): MaterializedToken {
  return deepFreeze(
    decodePersistedTokenRecord(yVar, { setId, tokenId }),
  ) as MaterializedToken;
}

export function rebuildModeShadow(yMode: Y.Map<unknown>, expectedId?: string): Theme {
  assertExactPersistedRecordKeys(
    yMode,
    MODE_RECORD_KEYS,
    new Set([SYS_ID, SYS_NAME, MODE_GROUP, MODE_SELECTED_SETS]),
    'theme',
  );
  const id = yMode.get(SYS_ID);
  if (expectedId === undefined) assertValidIdentityString(id, 'modes.id');
  else assertMatchingIdentityString(id, expectedId, 'modes.id');
  const name = yMode.get(SYS_NAME);
  const groupId = yMode.get(MODE_GROUP);
  assertValidEntityName(name, 'modes.name');
  assertValidIdentityString(groupId, 'modes.groupId');
  const rawStatuses = yMode.get(MODE_SELECTED_SETS);
  if (rawStatuses !== undefined && !Array.isArray(rawStatuses)) {
    throw new TokenDataValidationError({
      reason: 'InvalidRelation',
      field: 'theme.tokenSetStatuses',
      value: String(rawStatuses),
    });
  }
  const sets = (rawStatuses ?? []).map((raw, index) => {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new TokenDataValidationError({
        reason: 'InvalidRelation',
        field: `theme.tokenSetStatuses[${index}]`,
        value: String(raw),
      });
    }
    const record = raw as Record<string, unknown>;
    if (
      Object.keys(record).length !== 2 ||
      !Object.prototype.hasOwnProperty.call(record, 'tokenSetId') ||
      !Object.prototype.hasOwnProperty.call(record, 'status')
    ) {
      throw new TokenDataValidationError({
        reason: 'InvalidRelation',
        field: `theme.tokenSetStatuses[${index}]`,
        value: 'unsupported fields',
      });
    }
    const status = record.status;
    if (typeof record.tokenSetId !== 'string' || !isTokenSetStatus(status)) {
      throw new TokenDataValidationError({
        reason: 'InvalidRelation',
        field: `theme.tokenSetStatuses[${index}]`,
        value: String(record.status),
      });
    }
    return { setId: record.tokenSetId, status };
  });
  return prepareTheme({
    id,
    name,
    groupId,
    sets,
  });
}

export function rebuildCollectionShadow(
  yColl: Y.Map<unknown>,
  expectedId?: string,
): ThemeGroup {
  assertExactPersistedRecordKeys(
    yColl,
    COLLECTION_RECORD_KEYS,
    new Set([SYS_ID, SYS_NAME, COLLECTION_MODE_IDS]),
    'themeGroup',
  );
  const id = yColl.get(SYS_ID);
  if (expectedId === undefined) assertValidIdentityString(id, 'collections.id');
  else assertMatchingIdentityString(id, expectedId, 'collections.id');
  const name = yColl.get(SYS_NAME);
  assertValidEntityName(name, 'collections.name');
  const themeIds = yColl.get(COLLECTION_MODE_IDS);
  if (!Array.isArray(themeIds)) {
    throw new TokenDataValidationError({
      reason: 'InvalidRelation',
      field: 'themeGroup.themeIds',
      value: String(themeIds),
    });
  }
  return prepareThemeGroup({
    id,
    name,
    themeIds,
  });
}

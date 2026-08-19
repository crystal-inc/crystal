/**
 * Y.Map → POJO rebuild for Token Sets / Token Themes / Token Theme Groups.
 *
 * Token Sets hold a nested `tokens: Y.Map<tokenId, Y.Map>`; each Token is
 * stored with its path and plain JSON fields. Token Theme records use canonical
 * Token Theme / Token Theme Group field names and adapt into runtime types
 * here.
 */

import type * as Y from 'yjs';
import { deepFreeze } from '@repo/shared';
import type {
  TokenThemeGroup,
  TokenId,
  MaterializedToken,
  MaterializedTokenSet,
  TokenTheme,
} from './types';
import { persistentOrderedMapFrom } from '../collections/PersistentOrderedMap';
import {
  TOKEN_THEME_GROUP_THEME_IDS,
  TOKEN_THEME_GROUP_ID,
  TOKEN_THEME_SET_STATUSES,
  SYS_ID,
  SYS_NAME,
  SYS_VERSION,
} from './keys';
import { decodePersistedTokenRecord } from './persistedToken';
import { isTokenSetStatus } from './preparedEntities';
import { prepareTokenThemeGroup, prepareTokenTheme } from './preparedEntities';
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
  TOKEN_THEME_GROUP_ID,
  TOKEN_THEME_SET_STATUSES,
]);
const COLLECTION_RECORD_KEYS = new Set([
  SYS_ID,
  SYS_NAME,
  SYS_VERSION,
  TOKEN_THEME_GROUP_THEME_IDS,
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

export function rebuildTokenThemeShadow(yMode: Y.Map<unknown>, expectedId?: string): TokenTheme {
  assertExactPersistedRecordKeys(
    yMode,
    MODE_RECORD_KEYS,
    new Set([SYS_ID, SYS_NAME, TOKEN_THEME_GROUP_ID, TOKEN_THEME_SET_STATUSES]),
    'theme',
  );
  const id = yMode.get(SYS_ID);
  if (expectedId === undefined) assertValidIdentityString(id, 'modes.id');
  else assertMatchingIdentityString(id, expectedId, 'modes.id');
  const name = yMode.get(SYS_NAME);
  const groupId = yMode.get(TOKEN_THEME_GROUP_ID);
  assertValidEntityName(name, 'modes.name');
  assertValidIdentityString(groupId, 'modes.groupId');
  const rawStatuses = yMode.get(TOKEN_THEME_SET_STATUSES);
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
  return prepareTokenTheme({
    id,
    name,
    groupId,
    sets,
  });
}

export function rebuildTokenThemeGroupShadow(
  yColl: Y.Map<unknown>,
  expectedId?: string,
): TokenThemeGroup {
  assertExactPersistedRecordKeys(
    yColl,
    COLLECTION_RECORD_KEYS,
    new Set([SYS_ID, SYS_NAME, TOKEN_THEME_GROUP_THEME_IDS]),
    'themeGroup',
  );
  const id = yColl.get(SYS_ID);
  if (expectedId === undefined) assertValidIdentityString(id, 'collections.id');
  else assertMatchingIdentityString(id, expectedId, 'collections.id');
  const name = yColl.get(SYS_NAME);
  assertValidEntityName(name, 'collections.name');
  const themeIds = yColl.get(TOKEN_THEME_GROUP_THEME_IDS);
  if (!Array.isArray(themeIds)) {
    throw new TokenDataValidationError({
      reason: 'InvalidRelation',
      field: 'themeGroup.themeIds',
      value: String(themeIds),
    });
  }
  return prepareTokenThemeGroup({
    id,
    name,
    themeIds,
  });
}

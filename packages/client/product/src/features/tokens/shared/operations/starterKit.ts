/** Token presets append through the canonical import as one undoable action. */
import { generateId } from '@repo/shared';
import {
  createTokenId,
  type PersistedToken,
  type SerializedTokenStoreV1,
  type TokenSetStatus,
} from '@repo/engine/tokens';
import { importTokenStore, type WorkspaceDoc } from '@repo/workspace';
import { TOKEN_GEOMETRY_PROPAGATION } from '@/features/editor/core/tokens/tokenGeometryPropagation';
import { STARTER_KITS } from '../presets/catalog';
import type { StarterKitId, StarterKitToken } from '../presets/types';

export interface StarterKitIds {
  readonly token: () => string;
  readonly entity: () => string;
}

const DEFAULT_IDS: StarterKitIds = { token: createTokenId, entity: generateId };

/** Each build mints fresh IDs so the same preset can be appended again. */
export function buildStarterKit(
  ids: StarterKitIds = DEFAULT_IDS,
  presetId: StarterKitId = 'crystal-basics',
): SerializedTokenStoreV1 {
  const kit = STARTER_KITS[presetId];
  const tokens: Record<string, PersistedToken> = {};
  const tokenSets: Record<string, SerializedTokenStoreV1['tokenSets'][string]> =
    {};
  const themes: Record<string, SerializedTokenStoreV1['themes'][string]> = {};
  const themeGroups: Record<
    string,
    SerializedTokenStoreV1['themeGroups'][string]
  > = {};
  const activeThemes: Record<string, string> = {};
  const tokenSetStatuses: Record<string, TokenSetStatus> = {};
  const tokenSetOrder: string[] = [];

  const addSet = (name: string, definitions: readonly StarterKitToken[]) => {
    const setId = ids.entity();
    tokenSets[setId] = { id: setId, name };
    tokenSetOrder.push(setId);
    tokenSetStatuses[setId] = 'enabled';
    for (const { path, value } of definitions) {
      const id = ids.token();
      tokens[id] = { id, tokenSetId: setId, path, type: value.type, value };
    }
    return setId;
  };

  const basics = presetId === 'crystal-basics';
  const coreName = kit.modes ? `${kit.name} / Core` : kit.name;
  if (kit.core.length > 0) addSet(basics ? 'core' : coreName, kit.core);
  if (kit.modes) {
    const lightSetId = addSet(
      basics ? 'light' : `${kit.name} / Light`,
      kit.modes.light,
    );
    const darkSetId = addSet(
      basics ? 'dark' : `${kit.name} / Dark`,
      kit.modes.dark,
    );
    const groupId = ids.entity();
    const lightId = ids.entity();
    const darkId = ids.entity();
    themes[lightId] = {
      id: lightId,
      name: 'Light',
      themeGroupId: groupId,
      tokenSetStatuses: { ...tokenSetStatuses, [darkSetId]: 'disabled' },
    };
    themes[darkId] = {
      id: darkId,
      name: 'Dark',
      themeGroupId: groupId,
      tokenSetStatuses: { ...tokenSetStatuses, [lightSetId]: 'disabled' },
    };
    themeGroups[groupId] = {
      id: groupId,
      name: 'Mode',
      themeIds: [lightId, darkId],
    };
    activeThemes[groupId] = lightId;
  }

  return {
    kind: 'crystal-token-store',
    schemaVersion: 1,
    tokens,
    tokenSets,
    themes,
    themeGroups,
    activeThemes,
    tokenSetOrder,
    tokenSetStatuses,
  };
}

export async function insertStarterKit(
  doc: WorkspaceDoc,
  presetId: StarterKitId = 'crystal-basics',
): Promise<
  { readonly ok: true } | { readonly ok: false; readonly error: string }
> {
  const result = await importTokenStore(
    doc,
    {
      format: 'native',
      mode: 'append',
      input: buildStarterKit(DEFAULT_IDS, presetId),
    },
    TOKEN_GEOMETRY_PROPAGATION,
  );
  return result.ok
    ? { ok: true }
    : {
        ok: false,
        error: result.diagnostics
          .map((diagnostic) => diagnostic.message)
          .join('\n'),
      };
}

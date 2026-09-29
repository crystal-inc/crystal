/**
 * "Insert starter kit" (spec §4.6): a small palette, spacing / radius / font-size
 * scales, two typography Tokens and a Mode group with Light / Dark, inserted
 * as ONE workspace action through the canonical import.
 *
 * Every id is minted fresh per build, so the kit appends cleanly into any
 * store — including one that already holds an earlier copy of it.
 */
import { generateId } from '@repo/shared';
import {
  createTokenId,
  type PersistedToken,
  type SerializedTokenStoreV1,
  type TokenType,
  type TokenValue,
} from '@repo/engine/tokens';
import { importTokenStore, type WorkspaceDoc } from '@repo/workspace';
import { TOKEN_GEOMETRY_PROPAGATION } from '@/features/editor/core/tokens/tokenGeometryPropagation';

export interface StarterKitIds {
  readonly token: () => string;
  readonly entity: () => string;
}

const DEFAULT_IDS: StarterKitIds = { token: createTokenId, entity: generateId };

type PrimitiveType = Exclude<TokenType, 'typography' | 'shadow' | 'stroke'>;
type Primitive = readonly [path: string, type: PrimitiveType, source: string];

const CORE: readonly Primitive[] = [
  ['palette.blue.500', 'color', '#3b5bfdff'],
  ['palette.gray.100', 'color', '#f3f4f6ff'],
  ['palette.gray.500', 'color', '#6b7280ff'],
  ['palette.gray.900', 'color', '#111318ff'],
  ['palette.white', 'color', '#ffffffff'],
  ['spacing.xs', 'spacing', '4'],
  ['spacing.sm', 'spacing', '8'],
  ['spacing.md', 'spacing', '16'],
  ['spacing.lg', 'spacing', '24'],
  ['spacing.xl', 'spacing', '32'],
  ['radius.sm', 'borderRadius', '4'],
  ['radius.md', 'borderRadius', '8'],
  ['radius.lg', 'borderRadius', '16'],
  ['font.size.sm', 'fontSize', '12'],
  ['font.size.md', 'fontSize', '16'],
  ['font.size.lg', 'fontSize', '24'],
  ['font.size.xl', 'fontSize', '32'],
];

const TYPOGRAPHY: readonly (readonly [
  path: string,
  fontSize: string,
  fontWeight: string,
  lineHeight: string,
])[] = [
  ['typography.heading', '32', '600', '40'],
  ['typography.body', '16', '400', '24'],
];

const MODE_COLORS: Readonly<Record<'light' | 'dark', readonly Primitive[]>> = {
  light: [
    ['color.bg', 'color', '{palette.white}'],
    ['color.text', 'color', '{palette.gray.900}'],
    ['color.accent', 'color', '{palette.blue.500}'],
  ],
  dark: [
    ['color.bg', 'color', '{palette.gray.900}'],
    ['color.text', 'color', '{palette.gray.100}'],
    ['color.accent', 'color', '{palette.blue.500}'],
  ],
};

export function buildStarterKit(
  ids: StarterKitIds = DEFAULT_IDS,
): SerializedTokenStoreV1 {
  const setIds = { core: ids.entity(), light: ids.entity(), dark: ids.entity() };
  const tokens: Record<string, PersistedToken> = {};
  const add = (
    tokenSetId: string,
    path: string,
    type: TokenType,
    value: TokenValue,
  ) => {
    const id = ids.token();
    tokens[id] = { id, tokenSetId, path, type, value };
  };
  for (const [path, type, source] of CORE) {
    add(setIds.core, path, type, { type, source } as TokenValue);
  }
  for (const [path, fontSize, fontWeight, lineHeight] of TYPOGRAPHY) {
    add(setIds.core, path, 'typography', {
      type: 'typography',
      parts: {
        fontFamily: 'Inter',
        fontSize,
        fontWeight,
        lineHeight,
        letterSpacing: '0',
      },
    } as TokenValue);
  }
  for (const mode of ['light', 'dark'] as const) {
    for (const [path, type, source] of MODE_COLORS[mode]) {
      add(setIds[mode], path, type, { type, source } as TokenValue);
    }
  }

  const groupId = ids.entity();
  const lightId = ids.entity();
  const darkId = ids.entity();
  return {
    kind: 'crystal-token-store',
    schemaVersion: 1,
    tokens,
    tokenSets: {
      [setIds.core]: { id: setIds.core, name: 'core' },
      [setIds.light]: { id: setIds.light, name: 'light' },
      [setIds.dark]: { id: setIds.dark, name: 'dark' },
    },
    themes: {
      [lightId]: {
        id: lightId,
        name: 'Light',
        themeGroupId: groupId,
        tokenSetStatuses: {
          [setIds.core]: 'enabled',
          [setIds.light]: 'enabled',
          [setIds.dark]: 'disabled',
        },
      },
      [darkId]: {
        id: darkId,
        name: 'Dark',
        themeGroupId: groupId,
        tokenSetStatuses: {
          [setIds.core]: 'enabled',
          [setIds.light]: 'disabled',
          [setIds.dark]: 'enabled',
        },
      },
    },
    themeGroups: {
      [groupId]: { id: groupId, name: 'Mode', themeIds: [lightId, darkId] },
    },
    activeThemes: { [groupId]: lightId },
    tokenSetOrder: [setIds.core, setIds.light, setIds.dark],
    tokenSetStatuses: {
      [setIds.core]: 'enabled',
      [setIds.light]: 'enabled',
      [setIds.dark]: 'enabled',
    },
  };
}

export async function insertStarterKit(
  doc: WorkspaceDoc,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  const result = await importTokenStore(
    doc,
    { format: 'native', mode: 'append', input: buildStarterKit() },
    TOKEN_GEOMETRY_PROPAGATION,
  );
  return result.ok
    ? { ok: true }
    : {
        ok: false,
        error: result.diagnostics.map((diagnostic) => diagnostic.message).join('\n'),
      };
}

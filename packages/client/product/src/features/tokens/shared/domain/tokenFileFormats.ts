/**
 * Which Token file the user picked, normalised to what the engine's two
 * canonical codecs accept. Native and standard envelopes pass through; a raw
 * DTCG tree or a Tokens Studio export is WRAPPED into the standard envelope
 * with fresh ids (so it always merges). Pure — no store is read.
 */
import { generateId } from '@repo/shared';
import type { TokenSetStatus } from '@repo/engine/tokens';
import { countNoun } from '@/shared/utils/countNoun';

export type TokenFileKind = 'native' | 'standard' | 'dtcg' | 'tokens-studio';

export type ClassifiedTokenFile =
  | {
      readonly ok: true;
      readonly kind: TokenFileKind;
      readonly format: 'native' | 'standard';
      readonly input: unknown;
    }
  | { readonly ok: false; readonly error: string };

export type ImportableTokenFile = Extract<ClassifiedTokenFile, { ok: true }>;

export interface TokenImportCounts {
  readonly tokens: number;
  readonly sets: number;
  readonly themeGroups: number;
}

const NOT_TOKENS = 'The file contains no tokens in a supported format';
const KEPT_GROUP_KEYS = new Set(['$type', '$description', '$extensions']);
const STUDIO_STATUS: Record<string, TokenSetStatus> = {
  enabled: 'enabled',
  source: 'reference-only',
  disabled: 'disabled',
};

type Tree = Record<string, unknown>;

function isRecord(value: unknown): value is Tree {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Writes an own data property. The keys come from an untrusted file, and plain
 * assignment of `__proto__` would replace the object's prototype instead of
 * recording a key.
 */
function put(target: Tree, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function isLegacyLeaf(node: Tree): boolean {
  return (
    'value' in node && typeof node.type === 'string' && !('$value' in node)
  );
}

/** DTCG `$`-leaves stay; Tokens Studio `{ value, type, description }` leaves are rewritten. */
function toStandardTree(node: Tree): Tree {
  const out: Tree = {};
  for (const [key, child] of Object.entries(node)) {
    if (key.startsWith('$')) {
      if (KEPT_GROUP_KEYS.has(key)) put(out, key, child);
      continue;
    }
    if (!isRecord(child)) continue;
    if ('$value' in child) {
      put(out, key, child);
    } else if (isLegacyLeaf(child)) {
      put(out, key, {
        $value: child.value,
        $type: child.type,
        ...(typeof child.description === 'string'
          ? { $description: child.description }
          : {}),
      });
    } else {
      put(out, key, toStandardTree(child));
    }
  }
  return out;
}

function countLeaves(node: Tree): number {
  let count = 0;
  for (const [key, child] of Object.entries(node)) {
    if (key.startsWith('$') || !isRecord(child)) continue;
    count += '$value' in child ? 1 : countLeaves(child);
  }
  return count;
}

function setNameFromFile(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? '';
  const name = base
    .replace(/(\.tokens)?\.json$/i, '')
    .replace(/\.tokens$/i, '');
  return name === '' ? 'tokens' : name;
}

interface StudioTheme {
  readonly name: string;
  readonly group?: string;
  readonly selectedTokenSets: Record<string, unknown>;
}

function isStudioTheme(value: unknown): value is StudioTheme {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    isRecord(value.selectedTokenSets)
  );
}

function standardEnvelope(
  sets: readonly { readonly name: string; readonly tree: Tree }[],
  themes: readonly StudioTheme[],
  createId: () => string,
): unknown {
  const tokenSets: Tree = {};
  const tokenSetOrder: string[] = [];
  const tokenSetStatuses: Record<string, TokenSetStatus> = {};
  const idByName = new Map<string, string>();
  for (const set of sets) {
    const id = createId();
    idByName.set(set.name, id);
    tokenSets[id] = { id, name: set.name, tokens: set.tree };
    tokenSetOrder.push(id);
    tokenSetStatuses[id] = 'enabled';
  }

  const themeGroups: Record<
    string,
    { id: string; name: string; themeIds: string[] }
  > = {};
  const groupIdByName = new Map<string, string>();
  const themeRecords: Tree = {};
  for (const theme of themes) {
    const groupName =
      typeof theme.group === 'string' && theme.group !== ''
        ? theme.group
        : 'Themes';
    let groupId = groupIdByName.get(groupName);
    if (groupId === undefined) {
      groupId = createId();
      groupIdByName.set(groupName, groupId);
      themeGroups[groupId] = { id: groupId, name: groupName, themeIds: [] };
    }
    const themeId = createId();
    themeGroups[groupId]!.themeIds.push(themeId);
    const statuses: Record<string, TokenSetStatus> = {};
    for (const [setName, rawStatus] of Object.entries(
      theme.selectedTokenSets,
    )) {
      const setId = idByName.get(setName);
      const status =
        typeof rawStatus === 'string' && Object.hasOwn(STUDIO_STATUS, rawStatus)
          ? STUDIO_STATUS[rawStatus]
          : undefined;
      if (setId !== undefined && status !== undefined) statuses[setId] = status;
    }
    themeRecords[themeId] = {
      id: themeId,
      name: theme.name,
      themeGroupId: groupId,
      tokenSetStatuses: statuses,
    };
  }

  return {
    kind: 'crystal-standard-token-store',
    schemaVersion: 1,
    tokenSets,
    themes: themeRecords,
    themeGroups,
    activeThemes: {},
    tokenSetOrder,
    tokenSetStatuses,
  };
}

export function classifyTokenFile(
  json: unknown,
  fileName: string,
  createId: () => string = generateId,
): ClassifiedTokenFile {
  if (!isRecord(json)) return { ok: false, error: NOT_TOKENS };
  if (json.kind === 'crystal-token-store') {
    return { ok: true, kind: 'native', format: 'native', input: json };
  }
  if (json.kind === 'crystal-standard-token-store') {
    return { ok: true, kind: 'standard', format: 'standard', input: json };
  }

  if ('$metadata' in json || '$themes' in json) {
    const declared =
      isRecord(json.$metadata) && Array.isArray(json.$metadata.tokenSetOrder)
        ? json.$metadata.tokenSetOrder.filter(
            (name): name is string => typeof name === 'string',
          )
        : [];
    const setNames = Object.keys(json).filter(
      (key) => !key.startsWith('$') && isRecord(json[key]),
    );
    const ordered = [
      ...declared.filter((name) => setNames.includes(name)),
      ...setNames.filter((name) => !declared.includes(name)),
    ];
    const sets = ordered
      .map((name) => ({ name, tree: toStandardTree(json[name] as Tree) }))
      .filter((set) => countLeaves(set.tree) > 0);
    if (sets.length === 0) return { ok: false, error: NOT_TOKENS };
    const themes = Array.isArray(json.$themes)
      ? json.$themes.filter(isStudioTheme)
      : [];
    return {
      ok: true,
      kind: 'tokens-studio',
      format: 'standard',
      input: standardEnvelope(sets, themes, createId),
    };
  }

  const tree = toStandardTree(json);
  if (countLeaves(tree) === 0) return { ok: false, error: NOT_TOKENS };
  return {
    ok: true,
    kind: 'dtcg',
    format: 'standard',
    input: standardEnvelope(
      [{ name: setNameFromFile(fileName), tree }],
      [],
      createId,
    ),
  };
}

export function countTokenImport(file: ImportableTokenFile): TokenImportCounts {
  const input = isRecord(file.input) ? file.input : {};
  const keysOf = (value: unknown) =>
    isRecord(value) ? Object.keys(value).length : 0;
  if (file.format === 'native') {
    return {
      tokens: keysOf(input.tokens),
      sets: keysOf(input.tokenSets),
      themeGroups: keysOf(input.themeGroups),
    };
  }
  const sets = isRecord(input.tokenSets) ? Object.values(input.tokenSets) : [];
  return {
    tokens: sets.reduce<number>(
      (sum, set) =>
        sum +
        (isRecord(set) && isRecord(set.tokens) ? countLeaves(set.tokens) : 0),
      0,
    ),
    sets: sets.length,
    themeGroups: keysOf(input.themeGroups),
  };
}

/** "+24 tokens, 2 sets, 1 theme group" (spec §4.7). */
export function formatImportSummary(counts: TokenImportCounts): string {
  return `+${countNoun(counts.tokens, 'token')}, ${countNoun(counts.sets, 'set')}, ${countNoun(counts.themeGroups, 'theme group')}`;
}

/**
 * The Table's Theme-columns mode (spec §6): one column per Theme of a group,
 * and for every path the Set that SUPPLIES it under each Theme — the Set an
 * edit to that cell writes to.
 *
 * The value itself comes from the engine's resolution snapshot for that Theme
 * (`getResolutionSnapshot({ themeOverrides })`). The supplier restates the one
 * rule that snapshot was built by: the LAST non-disabled Set in cascade order
 * holding the path wins, and a path its winner holds twice is dropped — so a
 * path absent from the snapshot has no supplier.
 */
import type {
  MaterializedTokenSet,
  Token,
  TokenId,
  TokenSetStatus,
  TokenTheme,
  TokenThemeGroup,
  TokenType,
} from '@repo/engine/tokens';
import { TOKEN_TYPE_CATALOG } from '../../../shared/domain/tokenTypeGroups';
import { compareTokenPaths } from './tokenTableRows';

export interface ThemeColumn {
  readonly themeId: string;
  readonly name: string;
}

export function themeColumnsFor(
  group: TokenThemeGroup,
  themes: ReadonlyMap<string, TokenTheme>,
): readonly ThemeColumn[] {
  return group.themeIds.flatMap((themeId) => {
    const theme = themes.get(themeId);
    return theme ? [{ themeId, name: theme.name }] : [];
  });
}

export interface ThemeSnapshotView {
  readonly themeId: string;
  readonly flatContext: ReadonlyMap<string, Token>;
  readonly setStatuses: ReadonlyMap<string, TokenSetStatus>;
}

export interface ThemeCellSupplier {
  readonly setId: string;
  readonly setName: string;
  readonly tokenId: TokenId;
}

export interface ThemeColumnsRow {
  readonly path: string;
  readonly type: TokenType;
  /** Index-aligned with the snapshots (the Theme columns). */
  readonly suppliers: readonly (ThemeCellSupplier | null)[];
}

const TYPE_ORDER = new Map(
  TOKEN_TYPE_CATALOG.map((entry, index) => [entry.type, index]),
);

function pathIndex(
  set: MaterializedTokenSet,
): ReadonlyMap<string, readonly TokenId[]> {
  const index = new Map<string, TokenId[]>();
  for (const token of set.tokens.values()) {
    const held = index.get(token.path);
    if (held) held.push(token.id);
    else index.set(token.path, [token.id]);
  }
  return index;
}

export function deriveThemeColumnRows(input: {
  readonly orderedSets: readonly MaterializedTokenSet[];
  readonly snapshots: readonly ThemeSnapshotView[];
}): readonly ThemeColumnsRow[] {
  const indexes = input.orderedSets.map((set) => ({
    set,
    byPath: pathIndex(set),
  }));
  const supplierFor = (
    path: string,
    snapshot: ThemeSnapshotView,
  ): ThemeCellSupplier | null => {
    if (!snapshot.flatContext.has(path)) return null;
    for (let at = indexes.length - 1; at >= 0; at -= 1) {
      const { set, byPath } = indexes[at]!;
      if ((snapshot.setStatuses.get(set.id) ?? 'disabled') === 'disabled')
        continue;
      const held = byPath.get(path);
      if (!held) continue;
      return held.length === 1
        ? { setId: set.id, setName: set.name, tokenId: held[0]! }
        : null;
    }
    return null;
  };

  const paths = new Set<string>();
  for (const snapshot of input.snapshots) {
    for (const path of snapshot.flatContext.keys()) paths.add(path);
  }

  const rows: ThemeColumnsRow[] = [];
  for (const path of paths) {
    const typed = input.snapshots
      .map((snapshot) => snapshot.flatContext.get(path))
      .find((candidate) => candidate !== undefined);
    if (!typed) continue;
    rows.push({
      path,
      type: typed.type,
      suppliers: input.snapshots.map((snapshot) => supplierFor(path, snapshot)),
    });
  }
  return rows.sort(
    (a, b) =>
      (TYPE_ORDER.get(a.type) ?? Number.MAX_SAFE_INTEGER) -
        (TYPE_ORDER.get(b.type) ?? Number.MAX_SAFE_INTEGER) ||
      compareTokenPaths(a.path, b.path),
  );
}

/** `true` where a cell reads exactly what the FIRST Theme's cell reads. */
export function sameAsFirst(
  texts: readonly (string | null)[],
): readonly boolean[] {
  const first = texts[0] ?? null;
  return texts.map(
    (text, index) => index > 0 && first !== null && text === first,
  );
}

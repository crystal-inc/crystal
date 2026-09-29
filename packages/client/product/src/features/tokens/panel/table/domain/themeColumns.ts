/**
 * The Table's Theme-columns mode (spec §6): one column per Theme of a group,
 * and for every path the Set that SUPPLIES it under each Theme — the Set an
 * edit to that cell writes to.
 *
 * Both the value and its supplier come from the engine's resolution snapshot
 * for that Theme (`getResolutionSnapshot({ themeOverrides })`): the token its
 * `flatContext` holds for a path carries the `id` and `setId` of the Set that
 * won the cascade — including a live preview (a rename in flight) the canonical
 * Sets do not show yet. A path absent from the snapshot has no supplier.
 */
import type {
  MaterializedTokenSet,
  Token,
  TokenId,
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

export function deriveThemeColumnRows(input: {
  /** Supplies only the Set NAMES; the snapshot decides which Set supplies. */
  readonly orderedSets: readonly MaterializedTokenSet[];
  readonly snapshots: readonly ThemeSnapshotView[];
}): readonly ThemeColumnsRow[] {
  const setNames = new Map(input.orderedSets.map((set) => [set.id, set.name]));
  const supplierFor = (
    path: string,
    snapshot: ThemeSnapshotView,
  ): ThemeCellSupplier | null => {
    const token = snapshot.flatContext.get(path);
    if (token?.id === undefined || token.setId === undefined) return null;
    const setName = setNames.get(token.setId);
    return setName === undefined
      ? null
      : { setId: token.setId, setName, tokenId: token.id };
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

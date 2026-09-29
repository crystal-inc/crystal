import { useMemo } from 'react';
import { asTokenResolutionContext, type TokenType } from '@repo/engine/tokens';
import {
  useBaseFontSize,
  useOrderedSets,
  useTokenThemeGroups,
  useTokenThemes,
  useTokenVersion,
} from '@/features/editor/core/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  deriveThemeColumnRows,
  sameAsFirst,
  themeColumnsFor,
  type ThemeCellSupplier,
  type ThemeColumn,
} from '../domain/themeColumns';
import { resolvedFace, type ResolvedFace } from '../grid/resolvedFace';

export interface ThemeColumnsCell {
  readonly supplier: ThemeCellSupplier | null;
  readonly face: ResolvedFace | null;
  readonly sameAsFirst: boolean;
}

export interface ThemeColumnsTableRow {
  readonly path: string;
  readonly type: TokenType;
  /** Index-aligned with the model's columns. */
  readonly cells: readonly ThemeColumnsCell[];
  /** Distinct supplying Sets, "light-colors / dark-colors". */
  readonly supplierNames: string;
}

export interface ThemeColumnsModel {
  readonly groupName: string;
  readonly columns: readonly ThemeColumn[];
  readonly rows: readonly ThemeColumnsTableRow[];
}

/**
 * The Theme-columns model for one group: what each path resolves to under each
 * of its Themes (the engine's own resolution snapshot, with the other groups'
 * active Themes kept), and which Set supplies each cell.
 *
 * `orderedSets` is the engine's `getSetOrder()` cascade order and each Theme's
 * statuses come straight from its snapshot — the two inputs the supplier rule
 * restates the snapshot from.
 */
export function useThemeColumns(groupId: string): ThemeColumnsModel | null {
  const doc = useWorkspaceDoc();
  const version = useTokenVersion();
  const groups = useTokenThemeGroups();
  const themes = useTokenThemes();
  const orderedSets = useOrderedSets();
  const [baseFontSize] = useBaseFontSize();

  return useMemo(() => {
    const group = groups.get(groupId);
    if (!group) return null;
    const columns = themeColumnsFor(group, themes);
    const snapshots = columns.map((column) => {
      const snapshot = doc.tokenStore.getResolutionSnapshot({
        themeOverrides: { [group.id]: column.themeId },
      });
      return {
        themeId: column.themeId,
        flatContext: snapshot.flatContext,
        setStatuses: snapshot.setStatuses,
        context: asTokenResolutionContext(snapshot.flatContext, baseFontSize),
      };
    });
    const rows = deriveThemeColumnRows({ orderedSets, snapshots }).map(
      (row): ThemeColumnsTableRow => {
        const faces = row.suppliers.map((supplier, index) => {
          const snapshot = snapshots[index]!;
          const token = snapshot.flatContext.get(row.path);
          return supplier && token
            ? resolvedFace(token, snapshot.context)
            : null;
        });
        const same = sameAsFirst(
          faces.map((face) => (face && !face.unresolved ? face.text : null)),
        );
        return {
          path: row.path,
          type: row.type,
          cells: row.suppliers.map((supplier, index) => ({
            supplier,
            face: faces[index] ?? null,
            sameAsFirst: same[index] ?? false,
          })),
          supplierNames: [
            ...new Set(
              row.suppliers.flatMap((supplier) =>
                supplier ? [supplier.setName] : [],
              ),
            ),
          ].join(' / '),
        };
      },
    );
    return { groupName: group.name, columns, rows };
    // `version` stands in for the store the snapshots read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, version, groups, themes, orderedSets, baseFontSize, groupId]);
}

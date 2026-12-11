import type { TokenTheme, TokenThemeGroup } from '@repo/engine/tokens';

/** A group with at most this many Themes gets a segmented control; more get a select. */
export const SEGMENTED_MAX_THEMES = 3;
/** At this many groups the header collapses the rows into one summary row. */
export const COLLAPSE_AT_GROUP_COUNT = 4;

export type ThemeControlKind = 'segmented' | 'select';

export function themeControlKind(themeCount: number): ThemeControlKind {
  return themeCount <= SEGMENTED_MAX_THEMES ? 'segmented' : 'select';
}

export interface ThemeGroupRow {
  readonly groupId: string;
  readonly name: string;
  readonly themes: readonly { readonly id: string; readonly name: string }[];
  /** The group's active Theme, or null when none (or a stale one) is active. */
  readonly activeThemeId: string | null;
  readonly control: ThemeControlKind;
}

export type ThemeHeaderLayout =
  | { readonly kind: 'none' }
  | { readonly kind: 'rows'; readonly rows: readonly ThemeGroupRow[] }
  | {
      readonly kind: 'summary';
      readonly rows: readonly ThemeGroupRow[];
      readonly summary: string;
    };

/**
 * How the Tokens panel header presents Theme switching (spec §4.1.3): one row
 * per group that has Themes, collapsed into a single summary once there are
 * {@link COLLAPSE_AT_GROUP_COUNT} or more; nothing at all without Themes.
 */
export function themeHeaderLayout(
  groups: readonly TokenThemeGroup[],
  themes: ReadonlyMap<string, TokenTheme>,
  active: ReadonlyMap<string, string>,
): ThemeHeaderLayout {
  const rows: ThemeGroupRow[] = [];
  for (const group of groups) {
    const members = group.themeIds.flatMap((id) => {
      const member = themes.get(id);
      return member ? [{ id: member.id, name: member.name }] : [];
    });
    if (members.length === 0) continue;
    const activeId = active.get(group.id);
    rows.push({
      groupId: group.id,
      name: group.name,
      themes: members,
      activeThemeId:
        members.find((member) => member.id === activeId)?.id ?? null,
      control: themeControlKind(members.length),
    });
  }
  if (rows.length === 0) return { kind: 'none' };
  if (rows.length < COLLAPSE_AT_GROUP_COUNT) return { kind: 'rows', rows };
  const summary = rows
    .map(
      (row) =>
        row.themes.find((member) => member.id === row.activeThemeId)?.name ??
        '-',
    )
    .join(' · ');
  return { kind: 'summary', rows, summary };
}

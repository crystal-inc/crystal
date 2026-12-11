/**
 * The `editorSpace:<owner>` envelope as released 1.0.0 wrote it: version 1,
 * the panes beside Main and their tabs, the pane layout, and Main's saved view
 * per document (`mainViews`). Its reader drops the whole payload unless all
 * four are present and the layout's shares sum to 1, so an envelope written
 * for it carries an empty pane list and its default layout.
 */
export const EDITOR_SPACE_V1_VERSION = 1;
export const EDITOR_SPACE_V1_EMPTY_PANES: readonly never[] = [];
export const EDITOR_SPACE_V1_DEFAULT_LAYOUT = {
  shares: { main: 2 / 3, side: 1 / 3 },
  maximizedPaneId: null,
} as const;

/** Main's saved views in a version-1 envelope; entries it cannot read are skipped. */
export function readMainViewsV1(
  value: unknown,
): { key: string; viewState: unknown }[] | null {
  if (typeof value !== 'object' || value === null) return null;
  if (!('version' in value) || value.version !== EDITOR_SPACE_V1_VERSION)
    return null;
  if (!('mainViews' in value) || !Array.isArray(value.mainViews)) return null;
  const keys = new Set<string>();
  return value.mainViews.flatMap((view: unknown) => {
    if (
      typeof view !== 'object' ||
      view === null ||
      !('key' in view) ||
      typeof view.key !== 'string' ||
      !view.key ||
      keys.has(view.key)
    )
      return [];
    keys.add(view.key);
    return [
      {
        key: view.key,
        viewState: 'viewState' in view ? view.viewState : undefined,
      },
    ];
  });
}

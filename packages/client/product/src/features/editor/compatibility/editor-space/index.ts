import {
  EDITOR_SPACE_V1_DEFAULT_LAYOUT,
  EDITOR_SPACE_V1_EMPTY_PANES,
  EDITOR_SPACE_V1_VERSION,
  readMainViewsV1,
} from './v1';

/** What the editor keeps of its space between sessions: Main's saved views. */
export interface StoredEditorSpace {
  readonly mainViews: readonly {
    readonly key: string;
    readonly viewState: unknown;
  }[];
}

/**
 * Storage ingress for `editorSpace:<owner>`. 1.0.0 also saved the panes beside
 * Main and their layout; those are gone, and only Main's saved views are read.
 * The saved source is never rewritten here. `null` for anything unreadable.
 */
export function decodeStoredEditorSpace(
  value: unknown,
): StoredEditorSpace | null {
  const mainViews = readMainViewsV1(value);
  return mainViews ? { mainViews } : null;
}

/**
 * The envelope written for `editorSpace:<owner>`: the version-1 shape released
 * 1.0.0 reads, with no panes, so a client going back keeps Main's views.
 */
export function encodeStoredEditorSpace(space: StoredEditorSpace) {
  return {
    version: EDITOR_SPACE_V1_VERSION,
    panes: EDITOR_SPACE_V1_EMPTY_PANES,
    layout: EDITOR_SPACE_V1_DEFAULT_LAYOUT,
    mainViews: space.mainViews,
  };
}

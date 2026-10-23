import type { WorkspaceFontResource } from '../doc/WorkspaceDoc';

/** Source variable fonts remain usable when edits introduce a new weight tuple. */
export function findDocumentFont(
  fonts: readonly WorkspaceFontResource[],
  family: string,
  weight: number,
  italic: boolean,
) {
  return fonts
    .filter((font) => font.family === family)
    .sort(
      (a, b) =>
        Number(a.italic !== italic) - Number(b.italic !== italic) ||
        Math.abs(a.weight - weight) - Math.abs(b.weight - weight),
    )[0];
}

import type { WorkspaceFontResource } from '../design-document/WorkspaceDoc';

/** Keep every Unicode subset of the selected source face. Variable source weights remain reusable. */
export function findDocumentFonts(
  fonts: readonly WorkspaceFontResource[],
  family: string,
  weight: number,
  italic: boolean,
): readonly WorkspaceFontResource[] {
  const candidates = fonts
    .filter((font) => font.family === family && font.italic === italic)
    .sort((a, b) => Math.abs(a.weight - weight) - Math.abs(b.weight - weight));
  const selected = candidates[0];
  return selected
    ? candidates.filter((font) => font.weight === selected.weight)
    : [];
}
export function findDocumentFont(
  fonts: readonly WorkspaceFontResource[],
  family: string,
  weight: number,
  italic: boolean,
) {
  return findDocumentFonts(fonts, family, weight, italic)[0];
}

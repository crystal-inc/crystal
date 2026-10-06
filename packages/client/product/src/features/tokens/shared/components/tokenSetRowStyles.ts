import { INDENT_STEP, setRowIndent } from './tokenRowIndent';

export type TokenSetRowAppearance = 'default' | 'tile';

/** Tiles align their names with the other management rows. */
export function tokenSetRowIndent(
  level: number,
  appearance: TokenSetRowAppearance,
): number {
  return appearance === 'tile' ? 8 + INDENT_STEP * level : setRowIndent(level);
}

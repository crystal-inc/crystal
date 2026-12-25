import { INDENT_STEP, setRowIndent } from './tokenRowIndent';

export type TokenSetRowAppearance = 'default' | 'panel';

/** In the panel a name starts on the line of the other rows' icons. */
export function tokenSetRowIndent(
  level: number,
  appearance: TokenSetRowAppearance,
): number {
  return appearance === 'panel' ? 8 + INDENT_STEP * level : setRowIndent(level);
}

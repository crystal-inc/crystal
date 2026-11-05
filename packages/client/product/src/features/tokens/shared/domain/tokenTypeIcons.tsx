import type { TokenType } from '@repo/engine/tokens';
import type { IconComponent } from '@repo/ui-kit/icons';
import {
  AlignHorizontalDistributeCenter,
  AlignLeft,
  Anchor,
  Blend,
  Bookshelf,
  Braces,
  ColorsIcon,
  Brightness,
  Maximize2,
  Minus,
  MoveHorizontal,
  MoveVertical,
  Pen,
  Replace,
  Ruler,
  SquareDashedBottom,
  Type,
  Underline,
} from '@repo/ui-kit/icons';

/**
 * One glyph per Token type, for the group each type heads.
 *
 * Typed as a total map so the registry cannot grow a type that quietly heads an
 * unmarked group — a new member of `TokenType` fails to compile until it has a
 * face.
 *
 * The choices are readings, not derivations: a stroke width is the thickness of
 * a line, letter spacing pushes horizontally, a shadow is an offset copy. Where
 * a type had no obvious picture the glyph carries its category instead — the
 * three text types share the letterform, the shelf and the mark — so the column
 * still separates at a glance even where a single icon cannot say the word.
 */
export const TOKEN_TYPE_ICONS: Record<TokenType, IconComponent> = {
  color: ColorsIcon,
  number: Braces,
  dimension: Ruler,
  opacity: Blend,
  sizing: Maximize2,
  spacing: AlignHorizontalDistributeCenter,
  borderRadius: SquareDashedBottom,
  strokeWidth: Minus,
  fontSize: Type,
  lineHeight: MoveVertical,
  letterSpacing: MoveHorizontal,
  fontFamily: Bookshelf,
  fontWeight: Anchor,
  textCase: Replace,
  textDecoration: Underline,
  boolean: Braces,
  typography: AlignLeft,
  effect: Brightness,
  stroke: Pen,
};

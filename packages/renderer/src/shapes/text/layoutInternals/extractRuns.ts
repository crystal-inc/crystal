import {
  applyLeafFontMark,
  createDefaultLeafFontTuple,
  resolveTextFillMark,
} from '@repo/engine/nodes';
import { rgbaToCss } from '@repo/paint';
import { resolveLetterSpacing, resolveLineHeight } from '../measure';
import type { UnwrappedRun } from '../wrap';
import type {
  LetterSpacingValue,
  LineHeightValue,
  TextCase,
  TextDecoration,
} from '../types';
import type { Block } from './collectParagraphs';

/**
 * Turn a paragraph's inline content into a flat sequence of unwrapped runs,
 * each carrying its resolved mark values (fontSize, color, line-height, …)
 * and absolute PM positions. Non-text inline children advance the PM cursor
 * as opaque size-1 leaves.
 */
export function extractRuns(
  paragraph: Block,
  pmContentStart: number,
): UnwrappedRun[] {
  const out: UnwrappedRun[] = [];
  let pmCursor = pmContentStart;
  for (const child of paragraph.content ?? []) {
    if (child.type !== 'text') {
      // Non-text inline children advance the PM cursor as opaque leaves.
      pmCursor += 1;
      continue;
    }
    const font = createDefaultLeafFontTuple();
    const marks: Record<string, unknown> = Object.create(null);
    let fillsMark: NonNullable<Block['marks']>[number] | undefined;
    for (const mark of child.marks ?? []) {
      if (mark.type === 'fills') {
        fillsMark ??= mark;
        continue;
      }
      const value = mark.attrs?.value;
      if (!applyLeafFontMark(font, mark.type, value)) marks[mark.type] = value;
    }
    const fontSize = (marks.fontSize as number) ?? 16;
    const fontFamily = font.family;
    const fontWeight = font.weight;
    const fontStyle: UnwrappedRun['fontStyle'] = font.italic
      ? 'italic'
      : 'normal';
    // This read-only sample is for caret chrome; render-core paints full Fill.
    const fills = resolveTextFillMark(fillsMark, []);
    let color = 'transparent';
    for (let index = fills.length - 1; index >= 0; index -= 1) {
      const { visible, paint, opacity } = fills[index]!;
      if (!visible || paint.type !== 'solid') continue;
      color = rgbaToCss({ ...paint.color, a: paint.color.a * opacity });
      break;
    }
    const lineHeightPx = resolveLineHeight(
      marks.lineHeight as LineHeightValue | undefined,
      fontSize,
    );
    const letterSpacing = resolveLetterSpacing(
      marks.letterSpacing as LetterSpacingValue | undefined,
      fontSize,
    );
    const textDecoration = (marks.textDecoration as TextDecoration) ?? 'none';
    const textCase = (marks.textCase as TextCase) ?? 'none';
    const text = child.text ?? '';

    const pmStart = pmCursor;
    const pmEnd = pmStart + text.length;
    pmCursor = pmEnd;

    out.push({
      text,
      fontSize,
      fontFamily,
      fontWeight,
      fontStyle,
      color,
      letterSpacing,
      textDecoration,
      textCase,
      lineHeightPx,
      textDecorationStyle: (marks.textDecorationStyle ??
        null) as UnwrappedRun['textDecorationStyle'],
      textDecorationOffset: (marks.textDecorationOffset ??
        null) as UnwrappedRun['textDecorationOffset'],
      textDecorationThickness: (marks.textDecorationThickness ??
        null) as UnwrappedRun['textDecorationThickness'],
      textDecorationColor: (marks.textDecorationColor ??
        null) as UnwrappedRun['textDecorationColor'],
      textDecorationSkipInk: (marks.textDecorationSkipInk ??
        null) as UnwrappedRun['textDecorationSkipInk'],
      hyperlink: (marks.hyperlink ?? null) as UnwrappedRun['hyperlink'],
      pmStart,
      pmEnd,
    });
  }
  return out;
}

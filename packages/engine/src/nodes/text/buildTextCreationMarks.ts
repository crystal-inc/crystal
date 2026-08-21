import type { Mark } from 'prosemirror-model';
import type { TextPreset } from '../presets';
import { textSchema } from './schema';
import {
  canonicalizeTextFontSize,
  DEFAULT_TEXT_FONT_SIZE,
  type TextCreationProperties,
} from './textCreationProperties';

export function buildTextCreationMarks(
  preset: TextPreset,
  creationProperties?: TextCreationProperties,
): Mark[] {
  const runs = creationProperties ?? preset.runs;
  const fontSize =
    canonicalizeTextFontSize(runs.fontSize) ?? DEFAULT_TEXT_FONT_SIZE;
  return [
    textSchema.marks.fontSize.create({ value: fontSize, tokenRef: null }),
    textSchema.marks.fontFamily.create({
      value: runs.fontFamily,
      tokenRef: null,
    }),
    textSchema.marks.fontWeight.create({
      value: runs.fontWeight,
      tokenRef: null,
    }),
    textSchema.marks.color.create({
      value: preset.runs.color,
      tokenRef: null,
    }),
    textSchema.marks.lineHeight.create({
      value: runs.lineHeight,
      tokenRef: null,
    }),
    textSchema.marks.letterSpacing.create({
      value: runs.letterSpacing,
      tokenRef: null,
    }),
    textSchema.marks.textDecoration.create({
      value: preset.runs.textDecoration,
      tokenRef: null,
    }),
    textSchema.marks.textCase.create({
      value: preset.runs.textCase,
      tokenRef: null,
    }),
  ];
}

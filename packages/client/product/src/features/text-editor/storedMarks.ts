import type { Mark } from 'prosemirror-model';
import {
  canonicalizeTextFontSize,
  DEFAULT_TEXT_FONT_SIZE,
  textSchema,
  type TextPreset,
} from '@repo/engine/nodes';

export function buildPresetStoredMarks(preset: TextPreset): Mark[] {
  const fontSize =
    canonicalizeTextFontSize(preset.runs.fontSize) ?? DEFAULT_TEXT_FONT_SIZE;
  return [
    textSchema.marks.fontSize.create({ value: fontSize, variableRef: null }),
    textSchema.marks.fontFamily.create({ value: preset.runs.fontFamily, variableRef: null }),
    textSchema.marks.fontWeight.create({ value: preset.runs.fontWeight, variableRef: null }),
    textSchema.marks.color.create({ value: preset.runs.color, variableRef: null }),
    textSchema.marks.lineHeight.create({
      value: preset.runs.lineHeight,
      variableRef: null,
    }),
    textSchema.marks.letterSpacing.create({
      value: preset.runs.letterSpacing,
      variableRef: null,
    }),
    textSchema.marks.textDecoration.create({ value: preset.runs.textDecoration, variableRef: null }),
    textSchema.marks.textCase.create({ value: preset.runs.textCase, variableRef: null }),
  ];
}

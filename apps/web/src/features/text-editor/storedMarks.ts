import type { Mark } from 'prosemirror-model';
import { textSchema, type LineHeightValue, type LetterSpacingValue } from '@repo/engine/nodes/text/schema';
import type { TextPreset } from '@repo/engine/nodes';

function presetLineHeightToMarkValue(lh: TextPreset['runs']['lineHeight']): LineHeightValue {
  if (lh === 'auto') return { unit: 'auto' };
  // Numeric preset lineHeight is absolute pixels (the renderer's
  // `resolveLineHeight({ unit: 'px', value })` returns `value` as-is, no
  // fontSize multiplication).
  // If presets ever need percent / multiplier semantics they'd land here as
  // their own `unit: 'percent'` branch — kept as a separate tag rather than
  // overloading the px branch.
  return { unit: 'px', value: lh };
}

function presetLetterSpacingToMarkValue(ls: TextPreset['runs']['letterSpacing']): LetterSpacingValue {
  return { unit: 'px', value: ls };
}

export function buildPresetStoredMarks(preset: TextPreset): Mark[] {
  return [
    textSchema.marks.fontSize.create({ value: preset.runs.fontSize, variableRef: null }),
    textSchema.marks.fontFamily.create({ value: preset.runs.fontFamily, variableRef: null }),
    textSchema.marks.fontWeight.create({ value: preset.runs.fontWeight, variableRef: null }),
    textSchema.marks.color.create({ value: preset.runs.color, variableRef: null }),
    textSchema.marks.lineHeight.create({
      value: presetLineHeightToMarkValue(preset.runs.lineHeight),
      variableRef: null,
    }),
    textSchema.marks.letterSpacing.create({
      value: presetLetterSpacingToMarkValue(preset.runs.letterSpacing),
      variableRef: null,
    }),
    textSchema.marks.textDecoration.create({ value: preset.runs.textDecoration, variableRef: null }),
    textSchema.marks.textCase.create({ value: preset.runs.textCase, variableRef: null }),
  ];
}

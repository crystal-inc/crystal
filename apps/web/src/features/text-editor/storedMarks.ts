import type { Mark } from 'prosemirror-model';
import { textSchema, type LineHeightValue, type LetterSpacingValue } from '@repo/engine/nodes/text/schema';
import type { TextPreset } from '@repo/engine/nodes';

function presetLineHeightToMarkValue(lh: TextPreset['runs']['lineHeight']): LineHeightValue {
  if (lh === 'auto') return { unit: 'auto' };
  // Preset value is interpreted as an absolute multiplier of fontSize today;
  // engine moves to typed unit objects — pass through as px (single source
  // of truth for unit semantics lives in the renderer, stage 2).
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

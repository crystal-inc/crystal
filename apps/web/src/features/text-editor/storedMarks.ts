import type { Mark } from 'prosemirror-model';
import { textSchema } from '@repo/engine/nodes/text/schema';
import type { TextPreset } from '@repo/engine/nodes';

export function buildPresetStoredMarks(preset: TextPreset): Mark[] {
  return [
    textSchema.marks.fontSize.create({ value: preset.runs.fontSize, variableRef: null }),
    textSchema.marks.fontFamily.create({ value: preset.runs.fontFamily, variableRef: null }),
    textSchema.marks.fontWeight.create({ value: preset.runs.fontWeight, variableRef: null }),
    textSchema.marks.color.create({ value: preset.runs.color, variableRef: null }),
    textSchema.marks.lineHeight.create({ value: preset.runs.lineHeight, variableRef: null }),
    textSchema.marks.letterSpacing.create({ value: preset.runs.letterSpacing, variableRef: null }),
    textSchema.marks.textDecoration.create({ value: preset.runs.textDecoration, variableRef: null }),
    textSchema.marks.textTransform.create({ value: preset.runs.textTransform, variableRef: null }),
  ];
}

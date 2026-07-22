import {
  VARIABLE_SCOPES_BY_TYPE,
  type VariableScope,
  type VariableType,
} from '@repo/engine/variables';

/**
 * Per-type scope lists. Every entry leads with `NONE` (= "no restriction
 * expressed") and `ALL_SCOPES` (= "every applicable slot"); the rest
 * narrows by type so the picker only surfaces scopes that match.
 */

export const SCOPE_LABELS: Readonly<Record<VariableScope, string>> = {
  NONE: 'None',
  ALL_SCOPES: 'Show in all supported properties',
  TEXT_CONTENT: 'Text content',
  CORNER_RADIUS: 'Corner radius',
  WIDTH_HEIGHT: 'Width and height',
  GAP: 'Gap',
  STROKE_FLOAT: 'Stroke',
  OPACITY: 'Layer opacity',
  EFFECT_FLOAT: 'Effects',
  FONT_WEIGHT: 'Font weight',
  FONT_SIZE: 'Font size',
  LINE_HEIGHT: 'Line height',
  LETTER_SPACING: 'Letter spacing',
  PARAGRAPH_SPACING: 'Paragraph spacing',
  PARAGRAPH_INDENT: 'Paragraph indent',
  ALL_FILLS: 'Fill',
  FRAME_FILL: 'Frame',
  SHAPE_FILL: 'Shape',
  TEXT_FILL: 'Text',
  ALL_STROKES: 'All strokes',
  STROKE_COLOR: 'Stroke',
  EFFECT_COLOR: 'Effects',
  FONT_FAMILY: 'Font family',
  FONT_STYLE: 'Font style',
};

function scopes(values: readonly VariableScope[]) {
  return Object.freeze(
    values.map((value) =>
      Object.freeze({
        value,
        label: SCOPE_LABELS[value] ?? value,
      }),
    ),
  );
}

export const SCOPES_BY_TYPE: Partial<
  Readonly<
    Record<VariableType, readonly { readonly value: VariableScope; readonly label: string }[]>
  >
> = Object.freeze(
  Object.fromEntries(
    Object.entries(VARIABLE_SCOPES_BY_TYPE).map(([type, values]) => [type, scopes(values)]),
  ),
);

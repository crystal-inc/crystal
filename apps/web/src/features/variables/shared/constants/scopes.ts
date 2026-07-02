import type { VariableType } from '@repo/engine/variables';

/**
 * Per-type scope lists. Every entry leads with `NONE` (= "no restriction
 * expressed") and `ALL_SCOPES` (= "every applicable slot"); the rest
 * narrows by type so the picker only surfaces scopes that match.
 */

export const SCOPE_LABELS: Record<string, string> = {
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
  STROKE_COLOR: 'Stroke',
  EFFECT_COLOR: 'Effects',
  FONT_FAMILY: 'Font family',
  FONT_STYLE: 'Font style',
};

function scopes(...values: string[]) {
  return values.map((value) => ({ value, label: SCOPE_LABELS[value] ?? value }));
}

export const SCOPES_BY_TYPE: Partial<Record<VariableType, { value: string; label: string }[]>> = {
  color:            scopes('NONE', 'ALL_SCOPES', 'ALL_FILLS', 'FRAME_FILL', 'SHAPE_FILL', 'TEXT_FILL', 'STROKE_COLOR', 'EFFECT_COLOR'),
  borderRadius:     scopes('NONE', 'ALL_SCOPES', 'CORNER_RADIUS'),
  sizing:           scopes('NONE', 'ALL_SCOPES', 'WIDTH_HEIGHT', 'GAP'),
  spacing:          scopes('NONE', 'ALL_SCOPES', 'WIDTH_HEIGHT', 'GAP'),
  dimension:        scopes('NONE', 'ALL_SCOPES', 'WIDTH_HEIGHT', 'GAP', 'CORNER_RADIUS'),
  borderWidth:      scopes('NONE', 'ALL_SCOPES', 'STROKE_FLOAT'),
  opacity:          scopes('NONE', 'ALL_SCOPES', 'OPACITY'),
  fontFamily:       scopes('NONE', 'ALL_SCOPES', 'FONT_FAMILY'),
  fontWeight:       scopes('NONE', 'ALL_SCOPES', 'FONT_WEIGHT'),
  fontSize:         scopes('NONE', 'ALL_SCOPES', 'FONT_SIZE'),
  lineHeight:       scopes('NONE', 'ALL_SCOPES', 'LINE_HEIGHT'),
  letterSpacing:    scopes('NONE', 'ALL_SCOPES', 'LETTER_SPACING'),
  paragraphSpacing: scopes('NONE', 'ALL_SCOPES', 'PARAGRAPH_SPACING'),
  string:           scopes('NONE', 'ALL_SCOPES', 'TEXT_CONTENT', 'FONT_FAMILY', 'FONT_STYLE', 'FONT_WEIGHT'),
  boolean:          scopes('NONE'),
  number:           scopes('NONE', 'ALL_SCOPES', 'TEXT_CONTENT', 'WIDTH_HEIGHT', 'GAP', 'CORNER_RADIUS', 'STROKE_FLOAT', 'EFFECT_FLOAT', 'OPACITY', 'FONT_WEIGHT', 'FONT_SIZE', 'LINE_HEIGHT', 'LETTER_SPACING', 'PARAGRAPH_SPACING', 'PARAGRAPH_INDENT'),
};

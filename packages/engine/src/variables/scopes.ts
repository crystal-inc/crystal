import type { VariableScope, VariableType } from './types';

const scopes = <T extends readonly VariableScope[]>(...values: T): T => Object.freeze(values) as T;

/** Canonical finite scope vocabulary grouped by variable-type applicability. */
const GENERAL_SCOPES = ['NONE', 'ALL_SCOPES'] as const;

export const VARIABLE_SCOPES_BY_TYPE: Readonly<Record<VariableType, readonly VariableScope[]>> =
  Object.freeze({
    color: scopes(
      ...GENERAL_SCOPES,
      'ALL_FILLS',
      'FRAME_FILL',
      'SHAPE_FILL',
      'TEXT_FILL',
      'ALL_STROKES',
      'STROKE_COLOR',
      'EFFECT_COLOR',
    ),
    borderRadius: scopes(...GENERAL_SCOPES, 'CORNER_RADIUS'),
    sizing: scopes(...GENERAL_SCOPES, 'WIDTH_HEIGHT', 'GAP'),
    spacing: scopes(...GENERAL_SCOPES, 'WIDTH_HEIGHT', 'GAP'),
    dimension: scopes(...GENERAL_SCOPES, 'WIDTH_HEIGHT', 'GAP', 'CORNER_RADIUS'),
    borderWidth: scopes(...GENERAL_SCOPES, 'STROKE_FLOAT'),
    opacity: scopes(...GENERAL_SCOPES, 'OPACITY'),
    fontFamily: scopes(...GENERAL_SCOPES, 'FONT_FAMILY'),
    fontWeight: scopes(...GENERAL_SCOPES, 'FONT_WEIGHT'),
    fontSize: scopes(...GENERAL_SCOPES, 'FONT_SIZE'),
    lineHeight: scopes(...GENERAL_SCOPES, 'LINE_HEIGHT'),
    letterSpacing: scopes(...GENERAL_SCOPES, 'LETTER_SPACING'),
    paragraphSpacing: scopes(...GENERAL_SCOPES, 'PARAGRAPH_SPACING'),
    paragraphIndent: scopes(...GENERAL_SCOPES, 'PARAGRAPH_INDENT'),
    string: scopes(...GENERAL_SCOPES, 'TEXT_CONTENT', 'FONT_FAMILY', 'FONT_STYLE', 'FONT_WEIGHT'),
    boolean: scopes(...GENERAL_SCOPES),
    number: scopes(
      ...GENERAL_SCOPES,
      'TEXT_CONTENT',
      'WIDTH_HEIGHT',
      'GAP',
      'CORNER_RADIUS',
      'STROKE_FLOAT',
      'EFFECT_FLOAT',
      'OPACITY',
      'FONT_WEIGHT',
      'FONT_SIZE',
      'LINE_HEIGHT',
      'LETTER_SPACING',
      'PARAGRAPH_SPACING',
      'PARAGRAPH_INDENT',
    ),
    textCase: scopes(...GENERAL_SCOPES),
    textDecoration: scopes(...GENERAL_SCOPES),
    asset: scopes(...GENERAL_SCOPES),
    other: scopes(...GENERAL_SCOPES),
    typography: scopes(...GENERAL_SCOPES),
    boxShadow: scopes(...GENERAL_SCOPES),
    border: scopes(...GENERAL_SCOPES),
  });

export const VARIABLE_SCOPE_VALUES: readonly VariableScope[] = Object.freeze<VariableScope[]>([
  'CORNER_RADIUS',
  'WIDTH_HEIGHT',
  'GAP',
  'OPACITY',
  'STROKE_FLOAT',
  'EFFECT_FLOAT',
  'FONT_WEIGHT',
  'FONT_SIZE',
  'LINE_HEIGHT',
  'LETTER_SPACING',
  'PARAGRAPH_SPACING',
  'PARAGRAPH_INDENT',
  'ALL_FILLS',
  'FRAME_FILL',
  'SHAPE_FILL',
  'TEXT_FILL',
  'ALL_STROKES',
  'STROKE_COLOR',
  'EFFECT_COLOR',
  'TEXT_CONTENT',
  'FONT_FAMILY',
  'FONT_STYLE',
  'ALL_SCOPES',
  'NONE',
]);

const variableScopeLookup = new Set<VariableScope>(VARIABLE_SCOPE_VALUES);

export function isVariableScope(value: unknown): value is VariableScope {
  return typeof value === 'string' && variableScopeLookup.has(value as VariableScope);
}

export function isScopeApplicableToType(scope: VariableScope, type: VariableType): boolean {
  return VARIABLE_SCOPES_BY_TYPE[type].includes(scope);
}

export function isCanonicalVariableScopeSelection(scopes: readonly VariableScope[]): boolean {
  if (scopes.length <= 1) return true;
  return !scopes.includes('NONE') && !scopes.includes('ALL_SCOPES');
}

export function toggleVariableScopeSelection(
  current: readonly VariableScope[],
  scope: VariableScope,
): VariableScope[] {
  if (current.includes(scope)) return current.filter((candidate) => candidate !== scope);
  if (scope === 'NONE' || scope === 'ALL_SCOPES') return [scope];
  return [
    ...current.filter((candidate) => candidate !== 'NONE' && candidate !== 'ALL_SCOPES'),
    scope,
  ];
}

export function variableScopesForExport(
  scopes: readonly VariableScope[],
): readonly VariableScope[] {
  return scopes.length === 1 && scopes[0] === 'NONE' ? [] : scopes;
}

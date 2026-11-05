import { BLEND_MODES, EFFECT_TYPES } from '@repo/paint';
import type { BindingTarget } from './binding/targets';

export type TokenResolvedKind =
  | 'color'
  | 'number'
  | 'boolean'
  | 'string'
  | 'typography'
  | 'effect'
  | 'stroke';

export type NumericPropertyUnit = 'unitless' | 'px' | 'rem' | 'em' | '%';

export interface NumericPropertySourceDefinition {
  readonly kind: 'numeric';
  readonly units: readonly NumericPropertyUnit[];
  readonly functions: readonly ['reference', 'arithmetic'];
  readonly percentageBasis: 'none' | 'ratio' | 'text';
  readonly materialization: 'number' | 'line-height' | 'letter-spacing';
  readonly range?: {
    readonly min?: number;
    readonly max?: number;
  };
}

export interface AtomicPropertySourceDefinition {
  readonly kind: 'atomic';
  readonly options?: readonly string[];
}

export type CompositePropertyProjectionTarget =
  | 'text.fontFamily'
  | 'text.fontSize'
  | 'text.fontWeight'
  | 'text.lineHeight'
  | 'text.letterSpacing'
  | 'text.paragraphSpacing'
  | 'text.paragraphIndent'
  | 'text.textCase'
  | 'text.textDecoration'
  | 'stroke.paint'
  | 'stroke.width'
  | 'stroke.style'
  | 'effect.type'
  | 'effect.color'
  | 'effect.offsetX'
  | 'effect.offsetY'
  | 'effect.radius'
  | 'effect.spread'
  | 'effect.blendMode';

export interface CompositePropertySourceFieldDefinition {
  readonly key: string;
  readonly property: CompositePropertyProjectionTarget;
}

export interface CompositePropertySourceDefinition {
  readonly kind: 'composite';
  readonly fields: readonly CompositePropertySourceFieldDefinition[];
}

export type CompositePropertySourceTarget =
  | {
      readonly kind: 'composite';
      readonly property: 'text.typography' | 'border.all';
    }
  | {
      readonly kind: 'composite';
      readonly property: 'effect.all';
      readonly effectKey?: string;
      readonly itemIndex?: number;
    };

export type PropertySourceTarget =
  | BindingTarget
  | CompositePropertySourceTarget;

export interface TokenPropertyContractDefinition {
  readonly resolvedKind: TokenResolvedKind;
  readonly source?:
    | NumericPropertySourceDefinition
    | AtomicPropertySourceDefinition
    | CompositePropertySourceDefinition;
}

const NUMBER_FUNCTIONS = ['reference', 'arithmetic'] as const;
const LENGTH_UNITS = ['unitless', 'px', 'rem', 'em', '%'] as const;
const UNITLESS = ['unitless'] as const;
const RATIO_UNITS = ['unitless', '%'] as const;

const numeric = (
  options: Omit<NumericPropertySourceDefinition, 'kind' | 'functions'>,
): TokenPropertyContractDefinition => ({
  resolvedKind: 'number',
  source: { kind: 'numeric', functions: NUMBER_FUNCTIONS, ...options },
});

const signedLength = numeric({
  units: LENGTH_UNITS,
  percentageBasis: 'none',
  materialization: 'number',
});
const nonNegativeLength = numeric({
  units: LENGTH_UNITS,
  percentageBasis: 'none',
  materialization: 'number',
  range: { min: 0 },
});
/** Ratio sources share the same unit and range contract across Properties and modifiers. */
export const RATIO_SOURCE_POLICY = {
  kind: 'numeric',
  functions: NUMBER_FUNCTIONS,
  units: RATIO_UNITS,
  percentageBasis: 'ratio',
  materialization: 'number',
  range: { min: 0, max: 1 },
} as const satisfies NumericPropertySourceDefinition;
const opacity: TokenPropertyContractDefinition = {
  resolvedKind: 'number',
  source: RATIO_SOURCE_POLICY,
};

const atomic = (
  resolvedKind: 'color' | 'boolean' | 'string',
  options?: readonly string[],
): TokenPropertyContractDefinition => ({
  resolvedKind,
  source: { kind: 'atomic', ...(options ? { options } : {}) },
});
const color = atomic('color');
const string = atomic('string');
const composite = (
  fields: readonly CompositePropertySourceFieldDefinition[],
): CompositePropertySourceDefinition => ({ kind: 'composite', fields });

export const TOKEN_PROPERTY_CONTRACTS = Object.freeze({
  'geometry.x': signedLength,
  'geometry.y': signedLength,
  'geometry.width': nonNegativeLength,
  'geometry.height': nonNegativeLength,
  'geometry.rotation': numeric({
    units: UNITLESS,
    percentageBasis: 'none',
    materialization: 'number',
  }),
  'layout.minWidth': nonNegativeLength,
  'layout.maxWidth': nonNegativeLength,
  'layout.minHeight': nonNegativeLength,
  'layout.maxHeight': nonNegativeLength,
  'layout.gap': signedLength,
  'layout.counterAxisSpacing': signedLength,
  'layout.paddingTop': nonNegativeLength,
  'layout.paddingRight': nonNegativeLength,
  'layout.paddingBottom': nonNegativeLength,
  'layout.paddingLeft': nonNegativeLength,
  'appearance.opacity': opacity,
  'appearance.visible': atomic('boolean'),
  'fill.paint': color,
  'fill.opacity': opacity,
  'stroke.paint': color,
  'stroke.opacity': opacity,
  'stroke.width': nonNegativeLength,
  'stroke.style': atomic('string', ['solid', 'dashed', 'dotted']),
  'effect.type': atomic('string', EFFECT_TYPES),
  'effect.color': color,
  'effect.radius': nonNegativeLength,
  'effect.spread': signedLength,
  'effect.offsetX': signedLength,
  'effect.offsetY': signedLength,
  'effect.blendMode': atomic('string', BLEND_MODES),
  'cornerRadius.all': nonNegativeLength,
  'cornerRadius.topLeft': nonNegativeLength,
  'cornerRadius.topRight': nonNegativeLength,
  'cornerRadius.bottomRight': nonNegativeLength,
  'cornerRadius.bottomLeft': nonNegativeLength,
  'text.content': string,
  'text.fontFamily': string,
  'text.fontWeight': numeric({
    units: UNITLESS,
    percentageBasis: 'none',
    materialization: 'number',
    range: { min: 1, max: 1000 },
  }),
  'text.fontSize': nonNegativeLength,
  'text.lineHeight': numeric({
    units: LENGTH_UNITS,
    percentageBasis: 'text',
    materialization: 'line-height',
    range: { min: 0 },
  }),
  'text.letterSpacing': numeric({
    units: LENGTH_UNITS,
    percentageBasis: 'text',
    materialization: 'letter-spacing',
  }),
  'text.paragraphSpacing': nonNegativeLength,
  'text.paragraphIndent': signedLength,
  'text.textCase': atomic('string', [
    'none',
    'upper',
    'lower',
    'title',
    'small-caps',
  ]),
  'text.textDecoration': atomic('string', [
    'none',
    'underline',
    'strike',
    'underline-strike',
  ]),
  'text.typography': {
    resolvedKind: 'typography',
    source: composite([
      { key: 'fontFamily', property: 'text.fontFamily' },
      { key: 'fontSize', property: 'text.fontSize' },
      { key: 'fontWeight', property: 'text.fontWeight' },
      { key: 'lineHeight', property: 'text.lineHeight' },
      { key: 'letterSpacing', property: 'text.letterSpacing' },
      { key: 'paragraphSpacing', property: 'text.paragraphSpacing' },
      { key: 'paragraphIndent', property: 'text.paragraphIndent' },
      { key: 'textCase', property: 'text.textCase' },
      { key: 'textDecoration', property: 'text.textDecoration' },
    ]),
  },
  'effect.all': {
    resolvedKind: 'effect',
    source: composite([
      { key: 'type', property: 'effect.type' },
      { key: 'color', property: 'effect.color' },
      { key: 'x', property: 'effect.offsetX' },
      { key: 'y', property: 'effect.offsetY' },
      { key: 'radius', property: 'effect.radius' },
      { key: 'spread', property: 'effect.spread' },
    ]),
  },
  'border.all': {
    resolvedKind: 'stroke',
    source: composite([
      { key: 'color', property: 'stroke.paint' },
      { key: 'width', property: 'stroke.width' },
      { key: 'style', property: 'stroke.style' },
    ]),
  },
  // Per-side border paint is not materialized by the current scene model.
  'border.color': { resolvedKind: 'color' },
  'border.width': nonNegativeLength,
} satisfies Record<string, TokenPropertyContractDefinition>);

export type TokenPropertyTarget = keyof typeof TOKEN_PROPERTY_CONTRACTS;

export interface ExecutableTokenPropertyContract extends TokenPropertyContractDefinition {
  readonly property: TokenPropertyTarget;
}

export function propertyTargetForBindingTarget(
  target: BindingTarget,
): TokenPropertyTarget {
  switch (target.kind) {
    case 'transform':
      if (target.field === 'x') return 'geometry.x';
      if (target.field === 'y') return 'geometry.y';
      if (target.field === 'width') return 'geometry.width';
      if (target.field === 'height') return 'geometry.height';
      if (target.field === 'rotation') return 'geometry.rotation';
      return `layout.${target.field}`;
    case 'appearance':
      return 'appearance.opacity';
    case 'appearance-visibility':
      return 'appearance.visible';
    case 'fill':
      return target.field === 'paint' ? 'fill.paint' : 'fill.opacity';
    case 'stroke':
      if (target.field === 'paint') return 'stroke.paint';
      if (target.field === 'opacity') return 'stroke.opacity';
      return target.field === 'width' ? 'stroke.width' : 'stroke.style';
    case 'effect':
      if (target.field === 'color') return 'effect.color';
      if (target.field === 'type') return 'effect.type';
      if (target.field === 'blendMode') return 'effect.blendMode';
      return `effect.${target.field}`;
    case 'cornerRadius':
      return `cornerRadius.${target.field}`;
    case 'text':
      return `text.${target.field}`;
    case 'layout':
      return `layout.${target.field}`;
    case 'borderSide':
      return target.aspect === 'color' ? 'border.color' : 'border.width';
  }
}

export function propertyContractForBindingTarget(
  target: BindingTarget,
): ExecutableTokenPropertyContract {
  const property = propertyTargetForBindingTarget(target);
  return { property, ...TOKEN_PROPERTY_CONTRACTS[property] };
}

export function propertyContractForSourceTarget(
  target: PropertySourceTarget,
): ExecutableTokenPropertyContract {
  if (target.kind !== 'composite') {
    return propertyContractForBindingTarget(target);
  }
  return {
    property: target.property,
    ...TOKEN_PROPERTY_CONTRACTS[target.property],
  };
}

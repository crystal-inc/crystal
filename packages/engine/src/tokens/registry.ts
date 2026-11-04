import { EFFECT_TYPES } from '@repo/paint';
import type { TokenPropertyTarget, TokenType } from './registryTypes';
import {
  compileTokenTypeRegistry,
  type TokenRegistryDefinitionFor,
} from './registryCompiler';

const ALL_NUMBER_UNITS = ['unitless', 'px', 'rem', 'em', '%'] as const;
const NUMBER_FUNCTIONS = ['reference', 'arithmetic'] as const;
const REFERENCE_FUNCTION = ['reference'] as const;
const TEXT_CASE_OPTIONS = [
  'none',
  'upper',
  'lower',
  'title',
  'small-caps',
] as const;
const TEXT_DECORATION_OPTIONS = [
  'none',
  'underline',
  'strike',
  'underline-strike',
] as const;
const dimensionStandard = {
  dtcgType: 'dimension',
  disambiguation: 'crystal-type',
} as const;

const numeric = <Type extends TokenType>(
  type: Type,
  label: string,
  appliesTo: readonly TokenPropertyTarget[],
  options: {
    readonly units?: readonly ('unitless' | 'px' | 'rem' | 'em' | '%')[];
    readonly standard?: {
      readonly dtcgType: string;
      readonly disambiguation?: 'crystal-type';
    };
    readonly source?: string;
  } = {},
): TokenRegistryDefinitionFor<Type> => ({
  type,
  label,
  iconKey: type,
  value: { kind: 'atomic', resolvedKind: 'number' },
  authoring: {
    kind: 'number-source',
    units: options.units ?? ALL_NUMBER_UNITS,
    functions: NUMBER_FUNCTIONS,
  },
  appliesTo,
  defaultValue: {
    type,
    source: options.source ?? '0',
  } as TokenRegistryDefinitionFor<Type>['defaultValue'],
  standard: options.standard ?? dimensionStandard,
});

const text = <Type extends TokenType>(
  type: Type,
  label: string,
  appliesTo: readonly TokenPropertyTarget[],
  options: {
    readonly source?: string;
    readonly standard?: {
      readonly dtcgType: string;
      readonly disambiguation?: 'crystal-type';
    };
    readonly authoring?: TokenRegistryDefinitionFor<Type>['authoring'];
  } = {},
): TokenRegistryDefinitionFor<Type> => ({
  type,
  label,
  iconKey: type,
  value: { kind: 'atomic', resolvedKind: 'string' },
  authoring: options.authoring ?? {
    kind: 'text',
    functions: REFERENCE_FUNCTION,
  },
  appliesTo,
  ...(options.source === undefined
    ? {}
    : {
        defaultValue: {
          type,
          source: options.source,
        } as TokenRegistryDefinitionFor<Type>['defaultValue'],
      }),
  ...(options.standard ? { standard: options.standard } : {}),
});

const GEOMETRY_SIZE = [
  'geometry.width',
  'geometry.height',
  'layout.minWidth',
  'layout.maxWidth',
  'layout.minHeight',
  'layout.maxHeight',
] as const;
const SPACING = [
  'geometry.x',
  'geometry.y',
  'layout.gap',
  'layout.counterAxisSpacing',
  'layout.paddingTop',
  'layout.paddingRight',
  'layout.paddingBottom',
  'layout.paddingLeft',
  'effect.radius',
  'effect.spread',
  'effect.offsetX',
  'effect.offsetY',
] as const;
const CORNERS = [
  'cornerRadius.all',
  'cornerRadius.topLeft',
  'cornerRadius.topRight',
  'cornerRadius.bottomRight',
  'cornerRadius.bottomLeft',
] as const;
const NUMBER_PROPERTIES = [
  ...GEOMETRY_SIZE,
  ...SPACING,
  ...CORNERS,
  'geometry.rotation',
  'appearance.opacity',
  'fill.opacity',
  'stroke.opacity',
  'stroke.width',
  'border.width',
  'text.fontSize',
  'text.fontWeight',
  'text.lineHeight',
  'text.letterSpacing',
  'text.paragraphSpacing',
  'text.paragraphIndent',
] as const;

export const TOKEN_REGISTRY_DEFINITIONS = [
  {
    type: 'color',
    label: 'Color',
    iconKey: 'color',
    value: { kind: 'atomic', resolvedKind: 'color' },
    authoring: {
      kind: 'color',
      functions: ['reference', 'color-modifier'],
    },
    appliesTo: ['fill.paint', 'stroke.paint', 'effect.color'],
    defaultValue: { type: 'color', source: '#000000ff' },
    standard: { dtcgType: 'color' },
  },
  numeric('number', 'Number', NUMBER_PROPERTIES, {
    standard: { dtcgType: 'number', disambiguation: 'crystal-type' },
  }),
  numeric('dimension', 'Dimension', [
    ...GEOMETRY_SIZE,
    ...SPACING,
    ...CORNERS,
    'stroke.width',
    'border.width',
    'text.fontSize',
    'text.lineHeight',
    'text.letterSpacing',
    'text.paragraphSpacing',
    'text.paragraphIndent',
  ]),
  numeric(
    'opacity',
    'Opacity',
    ['appearance.opacity', 'fill.opacity', 'stroke.opacity'],
    {
      units: ['unitless', '%'],
      standard: { dtcgType: 'number', disambiguation: 'crystal-type' },
    },
  ),
  numeric('sizing', 'Sizing', GEOMETRY_SIZE),
  numeric('spacing', 'Spacing', SPACING),
  numeric('borderRadius', 'Border radius', CORNERS),
  numeric('strokeWidth', 'Stroke width', ['stroke.width', 'border.width']),
  numeric('fontSize', 'Font size', ['text.fontSize'], {
    standard: { dtcgType: 'fontSizes' },
  }),
  numeric('lineHeight', 'Line height', ['text.lineHeight'], { source: '150%' }),
  numeric('letterSpacing', 'Letter spacing', ['text.letterSpacing']),
  text('fontFamily', 'Font family', ['text.fontFamily'], {
    source: '',
    standard: { dtcgType: 'fontFamilies' },
  }),
  numeric('fontWeight', 'Font weight', ['text.fontWeight'], {
    units: ['unitless'],
    source: '400',
    standard: { dtcgType: 'fontWeights' },
  }),
  text('textCase', 'Text case', ['text.textCase'], {
    source: 'none',
    standard: { dtcgType: 'textCase' },
    authoring: {
      kind: 'select',
      options: TEXT_CASE_OPTIONS,
      functions: REFERENCE_FUNCTION,
    },
  }),
  text('textDecoration', 'Text decoration', ['text.textDecoration'], {
    source: 'none',
    standard: { dtcgType: 'textDecoration' },
    authoring: {
      kind: 'select',
      options: TEXT_DECORATION_OPTIONS,
      functions: REFERENCE_FUNCTION,
    },
  }),
  {
    type: 'boolean',
    label: 'Boolean',
    iconKey: 'boolean',
    value: { kind: 'atomic', resolvedKind: 'boolean' },
    authoring: {
      kind: 'select',
      options: ['false', 'true'],
      functions: REFERENCE_FUNCTION,
    },
    appliesTo: ['appearance.visible'],
    defaultValue: { type: 'boolean', source: 'false' },
    standard: { dtcgType: 'boolean' },
  },
  {
    type: 'typography',
    label: 'Typography',
    iconKey: 'typography',
    value: {
      kind: 'composite',
      resolvedKind: 'typography',
      cardinality: 'one',
      fields: [
        { key: 'fontFamily', type: 'fontFamily', required: true },
        { key: 'fontSize', type: 'fontSize', required: true },
        { key: 'fontWeight', type: 'fontWeight', required: true },
        { key: 'lineHeight', type: 'lineHeight', required: true },
        { key: 'letterSpacing', type: 'letterSpacing', required: true },
        { key: 'paragraphSpacing', type: 'dimension', required: false },
        { key: 'paragraphIndent', type: 'dimension', required: false },
        {
          key: 'textCase',
          type: 'textCase',
          required: false,
          options: TEXT_CASE_OPTIONS,
        },
        {
          key: 'textDecoration',
          type: 'textDecoration',
          required: false,
          options: TEXT_DECORATION_OPTIONS,
        },
      ],
    },
    authoring: {
      kind: 'fields',
      cardinality: 'one',
      functions: REFERENCE_FUNCTION,
    },
    appliesTo: ['text.typography'],
    defaultValue: {
      type: 'typography',
      parts: {
        fontFamily: 'Inter',
        fontSize: '16',
        fontWeight: '400',
        lineHeight: '24',
        letterSpacing: '0',
      },
    },
    standard: { dtcgType: 'typography' },
  },
  {
    type: 'effect',
    label: 'Effect',
    iconKey: 'effect',
    value: {
      kind: 'composite',
      resolvedKind: 'effect',
      cardinality: 'one',
      fields: [
        {
          key: 'type',
          required: true,
          options: EFFECT_TYPES,
        },
        {
          key: 'color',
          visibleFor: ['dropShadow', 'innerShadow'],
          type: 'color',
          required: true,
        },
        {
          key: 'opacity',
          sourceProperty: 'appearance.opacity',
          visibleFor: ['dropShadow', 'innerShadow'],
          type: 'opacity',
          required: false,
        },
        {
          key: 'x',
          visibleFor: ['dropShadow', 'innerShadow'],
          type: 'dimension',
          required: true,
        },
        {
          key: 'y',
          visibleFor: ['dropShadow', 'innerShadow'],
          type: 'dimension',
          required: true,
        },
        { key: 'radius', type: 'dimension', required: true },
        {
          key: 'spread',
          visibleFor: ['dropShadow', 'innerShadow'],
          type: 'dimension',
          required: true,
        },
      ],
    },
    authoring: {
      kind: 'fields',
      cardinality: 'one',
      functions: REFERENCE_FUNCTION,
    },
    appliesTo: ['effect.all'],
    defaultValue: {
      type: 'effect',
      parts: {
        type: 'dropShadow',
        color: '#00000040',
        x: '0',
        y: '4',
        radius: '8',
        spread: '0',
      },
    },
    standard: { dtcgType: 'effect' },
  },
  {
    type: 'stroke',
    label: 'Stroke',
    iconKey: 'stroke',
    value: {
      kind: 'composite',
      resolvedKind: 'stroke',
      cardinality: 'one',
      fields: [
        { key: 'color', type: 'color', required: true },
        { key: 'width', type: 'strokeWidth', required: true },
        {
          key: 'style',
          required: true,
          options: ['solid', 'dashed', 'dotted'],
        },
      ],
    },
    authoring: {
      kind: 'fields',
      cardinality: 'one',
      functions: REFERENCE_FUNCTION,
    },
    appliesTo: ['border.all'],
    defaultValue: {
      type: 'stroke',
      parts: { color: '#000000ff', width: '1', style: 'solid' },
    },
    standard: { dtcgType: 'stroke' },
  },
] as const satisfies readonly TokenRegistryDefinitionFor<TokenType>[];

type RegisteredTokenType = (typeof TOKEN_REGISTRY_DEFINITIONS)[number]['type'];
type MissingTokenType = Exclude<TokenType, RegisteredTokenType>;
type UnexpectedTokenType = Exclude<RegisteredTokenType, TokenType>;
const _compileTimeExhaustive: [MissingTokenType, UnexpectedTokenType] extends [
  never,
  never,
]
  ? true
  : never = true;
void _compileTimeExhaustive;

export const COMPILED_TOKEN_REGISTRY = compileTokenTypeRegistry(
  TOKEN_REGISTRY_DEFINITIONS,
);

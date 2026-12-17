import { createDefaultEndpoints } from '../shapeDefaults';
import type { BuiltinEffect, Fill, Stroke } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import type { FlexItemLayout } from '../../layout/types';
import { DEFAULT_FLEX_ITEM_LAYOUT } from '../../layout/defaults';
import { createDefaultConstraints } from '../../layout/constraints';
import type {
  AppearanceComponent,
  ChildrenComponent,
  ComponentLayerComponent,
  ComponentPropertiesComponent,
  ComponentPropertyDefsComponent,
  ComponentPropertyRefsComponent,
  ComponentSetComponent,
  ComponentVariantComponent,
  ConstraintsComponent,
  CornerRadiusComponent,
  CornerSmoothingComponent,
  EffectsComponent,
  ExportSettingsComponent,
  FillComponent,
  ImageComponent,
  InstanceComponent,
  LayoutGridComponent,
  NodeComponents,
  PathComponent,
  PointsComponent,
  StrokeComponent,
  TextComponent,
  TransformComponent,
  ValueSourcesComponent,
  TokenThemeOverridesComponent,
  EndpointComponent,
} from '../types';
import type { BehaviorComponent } from '../behavior';
import type { PrototypeComponent } from '../prototype';
import type { InstanceOverridesComponent } from '../../scene/componentIdentity';
import type { RadialShapeComponent } from '../radialShape';
import type {
  ComponentPropertySchemas,
  DynamicRecordDefinition,
  EditCapability,
  FieldSchemas,
  InternalDefinition,
  PropertyDefinition,
  StructuralDefinition,
  TextDocumentDefinition,
  CollectionItemFieldTarget,
  ComponentFieldTarget,
  NodeFieldTarget,
  TextFieldTarget,
} from './types';
import type { TextField } from '../../tokens/binding/textFields';

function property(
  capabilities: readonly EditCapability[],
): PropertyDefinition & { readonly bindable: false };
function property(
  capabilities: readonly EditCapability[],
  bindable: true,
): PropertyDefinition & { readonly bindable: true };
function property(
  capabilities: readonly EditCapability[],
  bindable = false,
): PropertyDefinition {
  return { kind: 'property', capabilities, bindable };
}

const structural = (
  capabilities: readonly EditCapability[],
): StructuralDefinition => ({ kind: 'structural', capabilities });

const internal = (): InternalDefinition => ({
  kind: 'internal',
  capabilities: [],
});

const textDocument = (
  capabilities: readonly EditCapability[],
): TextDocumentDefinition => ({ kind: 'text-document', capabilities });

const nested =
  <Value extends object>() =>
  <const Schema extends FieldSchemas<Value>>(
    value: Schema & Record<Exclude<keyof Schema, keyof Value>, never>,
  ) =>
    ({ kind: 'nested', capabilities: [], fields: value }) as const;

const stableCollection =
  <Item extends object>(capabilities: readonly EditCapability[]) =>
  <const Schema extends FieldSchemas<Item>>(
    itemFields: Schema & Record<Exclude<keyof Schema, keyof Item>, never>,
  ) =>
    ({
      kind: 'stable-collection',
      capabilities,
      itemFields,
    }) as const;

const dynamicRecord = (
  capabilities: readonly EditCapability[],
  bindable = false,
): DynamicRecordDefinition => ({
  kind: 'dynamic-record',
  capabilities,
  bindable,
});

const fields =
  <Value extends object>(options: { readonly create?: () => Value } = {}) =>
  <const Schema extends FieldSchemas<Value>>(
    value: Schema & Record<Exclude<keyof Schema, keyof Value>, never>,
  ) =>
    ({ kind: 'fields', fields: value, ...options }) as const;

const STYLE = ['style'] as const;
const CONTENT = ['content'] as const;
const VECTOR_GEOMETRY = ['vector-geometry'] as const;

export const NODE_PROPERTY_SCHEMA = {
  transform: fields<TransformComponent>()({
    x: property(['move'], true),
    y: property(['move'], true),
    width: property(['resize'], true),
    height: property(['resize'], true),
    rotation: property(['rotate'], true),
    skew: property(VECTOR_GEOMETRY),
    flipHorizontal: property(['flip']),
  }),
  appearance: fields<AppearanceComponent>()({
    opacity: property(STYLE, true),
    visible: property(STYLE, true),
    locked: property(['lock']),
    blendMode: property(STYLE),
  }),
  fills: fields<FillComponent>({ create: () => ({ fills: [] }) })({
    fills: stableCollection<Fill>(STYLE)({
      referenceId: internal(),
      paint: property(STYLE, true),
      opacity: property(STYLE, true),
      visible: property(STYLE),
      blendMode: property(STYLE),
    }),
  }),
  strokes: fields<StrokeComponent>({ create: () => ({ strokes: [] }) })({
    strokes: stableCollection<Stroke>(STYLE)({
      referenceId: internal(),
      paint: property(STYLE, true),
      weight: property(STYLE, true),
      opacity: property(STYLE, true),
      position: property(STYLE),
      visible: property(STYLE),
      blendMode: property(STYLE),
      dashPattern: property(STYLE, true),
      dashCap: property(STYLE),
      dashOffset: property(STYLE),
    }),
  }),
  effects: fields<EffectsComponent>({ create: () => ({ effects: [] }) })({
    effects: stableCollection<BuiltinEffect>(STYLE)({
      referenceId: internal(),
      type: property(STYLE, true),
      visible: property(STYLE),
      color: property(STYLE, true),
      offset: nested<NonNullable<BuiltinEffect['offset']>>()({
        x: property(STYLE, true),
        y: property(STYLE, true),
      }),
      radius: property(STYLE, true),
      spread: property(STYLE, true),
      blendMode: property(STYLE, true),
    }),
  }),
  cornerRadius: fields<CornerRadiusComponent>({
    create: () => ({ cornerRadius: uniformValue(0) }),
  })({
    cornerRadius: property(STYLE, true),
  }),
  cornerSmoothing: fields<CornerSmoothingComponent>({
    create: () => ({ cornerSmoothing: 0 }),
  })({
    cornerSmoothing: property(STYLE),
  }),
  children: fields<ChildrenComponent>()({
    clipContent: property(['clip-content']),
    // The aggregate is authored atomically; editable/bindable virtual leaves
    // are modeled explicitly below so identity never collapses to the object.
    flexLayout: property(['layout-container']),
  }),
  layoutChild: fields<FlexItemLayout>({
    create: () => structuredClone(DEFAULT_FLEX_ITEM_LAYOUT),
  })({
    sizing: property(['layout-child']),
    participation: property(['layout-child']),
    bounds: property(['layout-child']),
    wrapBasis: property(['layout-child']),
  }),
  constraints: fields<ConstraintsComponent>({
    create: createDefaultConstraints,
  })({
    horizontal: property(['constraints']),
    vertical: property(['constraints']),
  }),
  layoutGrids: fields<LayoutGridComponent>({ create: () => ({ grids: [] }) })({
    grids: property(['layout-container']),
  }),
  text: fields<TextComponent>()({
    autoResize: property(['content', 'resize']),
    verticalAlign: property(CONTENT),
    textTruncation: property(CONTENT),
    maxLines: property(CONTENT),
    leadingTrim: property(CONTENT),
    hangingPunctuation: property(CONTENT),
    hangingList: property(CONTENT),
    doc: textDocument(CONTENT),
  }),
  points: fields<PointsComponent>()({
    points: structural(VECTOR_GEOMETRY),
  }),
  endpoints: fields<EndpointComponent>({ create: createDefaultEndpoints })({
    start: property(STYLE),
    end: property(STYLE),
  }),
  image: fields<ImageComponent>()({
    src: property(CONTENT),
    fit: property(CONTENT),
    adjustments: property(CONTENT),
    cropTransform: property(CONTENT),
    tileScale: property(CONTENT),
  }),
  path: fields<PathComponent>()({
    subPaths: structural(VECTOR_GEOMETRY),
    fillRule: property(VECTOR_GEOMETRY),
  }),
  radialShape: fields<RadialShapeComponent>()({
    pointCount: property(VECTOR_GEOMETRY),
    innerRatio: property(VECTOR_GEOMETRY),
  }),
  exportSettings: fields<ExportSettingsComponent>({
    create: () => ({ settings: [] }),
  })({
    settings: property(['export']),
  }),
  behavior: fields<BehaviorComponent>({ create: () => ({ entries: [] }) })({
    entries: property(['behavior']),
  }),
  prototype: fields<PrototypeComponent>({
    create: () => ({ interactions: [] }),
  })({
    interactions: property(['prototype']),
    flowStart: property(['prototype']),
  }),
  componentSet: fields<ComponentSetComponent>()({
    defaultVariantId: internal(),
    variantAxes: internal(),
  }),
  componentVariant: fields<ComponentVariantComponent>()({
    coordinates: internal(),
  }),
  componentLayer: fields<ComponentLayerComponent>()({
    id: internal(),
  }),
  instance: fields<InstanceComponent>()({
    componentSetId: property(['component-swap']),
    variantId: property(['component-property']),
    interactiveVariants: internal(),
  }),
  instanceOverrides: fields<InstanceOverridesComponent>()({
    properties: internal(),
  }),
  componentPropertyDefs: fields<ComponentPropertyDefsComponent>()({
    definitions: internal(),
  }),
  componentPropertyRefs: fields<ComponentPropertyRefsComponent>()({
    visible: internal(),
    characters: internal(),
    mainComponent: internal(),
  }),
  componentProperties: fields<ComponentPropertiesComponent>({
    create: () => ({ values: {} }),
  })({
    values: dynamicRecord(['component-property']),
  }),
  valueSources: fields<ValueSourcesComponent>()({
    sources: internal(),
  }),
  themeOverrides: fields<TokenThemeOverridesComponent>()({
    overrides: internal(),
  }),
} as const satisfies ComponentPropertySchemas;

type MissingComponent = Exclude<
  keyof NodeComponents,
  keyof typeof NODE_PROPERTY_SCHEMA
>;
const EXHAUSTIVE_COMPONENT_SCHEMA: [MissingComponent] extends [never]
  ? true
  : never = true;
void EXHAUSTIVE_COMPONENT_SCHEMA;

export const NODE_FIELD_SCHEMA = {
  name: property(['rename']),
} as const;

type PropertySchema = typeof NODE_PROPERTY_SCHEMA;

type Prepend<Path, Head> = Path extends readonly unknown[]
  ? readonly [Head, ...Path]
  : never;

type BindablePaths<Fields> = {
  [Field in keyof Fields]-?: Fields[Field] extends {
    readonly kind: 'property';
    readonly bindable: true;
  }
    ? readonly [Field]
    : Fields[Field] extends {
          readonly kind: 'dynamic-record';
          readonly bindable: true;
        }
      ? readonly [Field, string]
      : Fields[Field] extends {
            readonly kind: 'nested';
            readonly fields: infer NestedFields;
          }
        ? Prepend<BindablePaths<NestedFields>, Field>
        : Fields[Field] extends { readonly kind: 'stable-collection' }
          ? readonly [Field]
          : never;
}[keyof Fields];

type BindableComponentTargets = {
  [Component in keyof PropertySchema]-?: Extract<
    ComponentFieldTarget,
    {
      readonly component: Component;
      readonly path: BindablePaths<PropertySchema[Component]['fields']>;
    }
  >;
}[keyof PropertySchema];

type StableCollectionDefinitionFor<
  Component extends CollectionItemFieldTarget['component'],
> = Extract<
  PropertySchema[Component]['fields'][keyof PropertySchema[Component]['fields']],
  { readonly kind: 'stable-collection' }
>;

type StableCollectionItemFieldsFor<
  Component extends CollectionItemFieldTarget['component'],
> =
  StableCollectionDefinitionFor<Component> extends {
    readonly itemFields: infer ItemFields;
  }
    ? ItemFields
    : never;

type SettablePaths<Fields> = {
  [Field in keyof Fields]-?: Fields[Field] extends {
    readonly kind: 'property';
  }
    ? readonly [Field]
    : Fields[Field] extends { readonly kind: 'dynamic-record' }
      ? readonly [Field, string]
      : Fields[Field] extends {
            readonly kind: 'nested';
            readonly fields: infer NestedFields;
          }
        ? Prepend<SettablePaths<NestedFields>, Field>
        : never;
}[keyof Fields];

type SettableComponentTargets = {
  [Component in keyof PropertySchema]-?: Extract<
    ComponentFieldTarget,
    {
      readonly component: Component;
      readonly path: SettablePaths<PropertySchema[Component]['fields']>;
    }
  >;
}[keyof PropertySchema];

type SemanticInstanceIdentityTarget = Extract<
  ComponentFieldTarget,
  {
    readonly component: 'instance';
    readonly path: readonly ['componentSetId' | 'variantId'];
  }
>;

type CurrentFlexLeafTarget = Extract<
  ComponentFieldTarget,
  {
    readonly component: 'children';
    readonly path: readonly ['flexLayout', ...unknown[]];
  }
>;

type CurrentFlexItemLeafTarget = Extract<
  ComponentFieldTarget,
  {
    readonly component: 'layoutChild';
    readonly path:
      readonly ['sizing', ...unknown[]] | readonly ['bounds', ...unknown[]];
  }
>;

type SettableCollectionFields<
  Component extends CollectionItemFieldTarget['component'],
  Fields,
> = {
  [Field in keyof Fields]-?: Fields[Field] extends {
    readonly kind: 'property';
  }
    ? Extract<
        CollectionItemFieldTarget,
        { readonly component: Component; readonly field: Field }
      >
    : Fields[Field] extends {
          readonly kind: 'nested';
          readonly fields: infer NestedFields;
        }
      ? {
          [SubField in keyof NestedFields]-?: NestedFields[SubField] extends {
            readonly kind: 'property';
          }
            ? Extract<
                CollectionItemFieldTarget,
                {
                  readonly component: Component;
                  readonly field: Field;
                  readonly subField: SubField;
                }
              >
            : never;
        }[keyof NestedFields]
      : never;
}[keyof Fields];

type SettableCollectionTargets = {
  [
    Component in CollectionItemFieldTarget['component']
  ]-?: SettableCollectionFields<
    Component,
    StableCollectionItemFieldsFor<Component>
  >;
}[CollectionItemFieldTarget['component']];

/** Exact property leaves accepted by ordinary semantic property writes. */
export type SettablePropertyTarget =
  | NodeFieldTarget
  | Exclude<SettableComponentTargets, SemanticInstanceIdentityTarget>
  | CurrentFlexLeafTarget
  | CurrentFlexItemLeafTarget
  | SettableCollectionTargets
  | TextFieldTarget;

type BindableCollectionFields<
  Component extends CollectionItemFieldTarget['component'],
  Fields,
> = {
  [Field in keyof Fields]-?: Fields[Field] extends {
    readonly kind: 'property';
    readonly bindable: true;
  }
    ? Extract<
        CollectionItemFieldTarget,
        { readonly component: Component; readonly field: Field }
      >
    : Fields[Field] extends {
          readonly kind: 'nested';
          readonly fields: infer NestedFields;
        }
      ? {
          [SubField in keyof NestedFields]-?: NestedFields[SubField] extends {
            readonly kind: 'property';
            readonly bindable: true;
          }
            ? Extract<
                CollectionItemFieldTarget,
                {
                  readonly component: Component;
                  readonly field: Field;
                  readonly subField: SubField;
                }
              >
            : never;
        }[keyof NestedFields]
      : never;
}[keyof Fields];

type BindableCollectionTargets = {
  [
    Component in CollectionItemFieldTarget['component']
  ]-?: BindableCollectionFields<
    Component,
    StableCollectionItemFieldsFor<Component>
  >;
}[CollectionItemFieldTarget['component']];

/** Canonical property addresses explicitly marked bindable by the schema. */
export type BindablePropertyTarget =
  | BindableComponentTargets
  | Extract<
      CurrentFlexLeafTarget,
      {
        readonly path:
          | readonly ['flexLayout', 'distribution', 'gap']
          | readonly ['flexLayout', 'counterAxis', 'gap']
          | readonly [
              'flexLayout',
              'padding',
              'top' | 'right' | 'bottom' | 'left',
            ];
      }
    >
  | Extract<
      CurrentFlexItemLeafTarget,
      {
        readonly path: readonly [
          'bounds',
          'horizontal' | 'vertical',
          'min' | 'max',
        ];
      }
    >
  | BindableCollectionTargets
  | Extract<
      CollectionItemFieldTarget,
      {
        readonly component: 'effects';
        readonly field: 'offset';
        readonly subField: 'x' | 'y';
      }
    >
  | Extract<TextFieldTarget, { readonly field: TextField }>;

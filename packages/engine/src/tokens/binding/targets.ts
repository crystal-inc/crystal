import { TEXT_FIELD_SCHEMA, type TextField } from './textFields';
import type {
  CollectionItemFieldTarget,
  ComponentFieldTarget,
  TextFieldTarget,
} from '../../nodes/propertySchema/types';
import type { BindablePropertyTarget } from '../../nodes/propertySchema/schema';
import type { PropertyTarget } from '../../nodes/propertySchema/types';

type DirectPathField<Path> = Path extends readonly [infer Field]
  ? Field
  : never;
type NestedPathField<Path, Parent> = Path extends readonly [Parent, infer Field]
  ? Field
  : never;
type DirectComponentField<Component extends ComponentFieldTarget['component']> =
  DirectPathField<
    Extract<ComponentFieldTarget, { component: Component }>['path']
  >;
type NestedComponentField<
  Component extends ComponentFieldTarget['component'],
  Parent,
> = NestedPathField<
  Extract<ComponentFieldTarget, { component: Component }>['path'],
  Parent
>;
type CollectionField<Component extends CollectionItemFieldTarget['component']> =
  Extract<CollectionItemFieldTarget, { component: Component }>['field'];

type TransformBindingField =
  | Extract<
      DirectComponentField<'transform'>,
      'width' | 'height' | 'x' | 'y' | 'rotation'
    >
  | Extract<
      DirectComponentField<'layoutChild'>,
      'minWidth' | 'maxWidth' | 'minHeight' | 'maxHeight'
    >;
type AppearanceBindingField = Extract<
  DirectComponentField<'appearance'>,
  'opacity'
>;
type FillBindingField = Extract<CollectionField<'fills'>, 'paint' | 'opacity'>;
type StrokeBindingField =
  | Extract<CollectionField<'strokes'>, 'paint' | 'opacity'>
  | 'width'
  | 'style';
type EffectBindingField =
  | Extract<
      CollectionField<'effects'>,
      'type' | 'color' | 'radius' | 'spread' | 'blendMode'
    >
  | 'offsetX'
  | 'offsetY';
type LayoutBindingField = Extract<
  NestedComponentField<'children', 'layout'>,
  'paddingTop' | 'paddingRight' | 'paddingBottom' | 'paddingLeft' | 'gap'
>;
type CanonicalTextField = TextField;

function isBindableTextField(
  field: TextFieldTarget['field'],
): field is CanonicalTextField {
  return field in TEXT_FIELD_SCHEMA;
}

/**
 * `itemIndex` (on the collection variants — `fill` / `stroke` / `effect`) is a
 * TRANSIENT positional hint the property panel attaches so the write-back can
 * stamp the RIGHT collection item when several are still unstamped (see
 * `ensureCollectionReferenceId`). It is deliberately EXCLUDED from
 * `bindingTargetKey` — the serialized entry key stays
 * `fill:${fillKey}:${field}` (a stable `valueSources` map key), so a row's
 * position never leaks into stored identity. `parseBindingTargetKey` therefore
 * round-trips a target WITHOUT `itemIndex` (undefined), which is correct: by the
 * time a stored key is parsed back the item already carries its `referenceId`,
 * so the positional hint isn't needed.
 */
export type BindingTarget =
  | {
      kind: 'transform';
      field: TransformBindingField;
    }
  | { kind: 'appearance'; field: AppearanceBindingField }
  | { kind: 'appearance-visibility' }
  | {
      kind: 'fill';
      fillKey: string;
      field: FillBindingField;
      itemIndex?: number;
    }
  | {
      kind: 'stroke';
      strokeKey: string;
      field: StrokeBindingField;
      itemIndex?: number;
    }
  | {
      kind: 'effect';
      effectKey: string;
      field: EffectBindingField;
      itemIndex?: number;
    }
  | {
      kind: 'cornerRadius';
      field: 'all' | 'topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft';
    }
  | { kind: 'text'; field: CanonicalTextField }
  | { kind: 'layout'; field: LayoutBindingField }
  | {
      kind: 'borderSide';
      side: 'top' | 'right' | 'bottom' | 'left';
      aspect: 'color' | 'width';
    };

/**
 * Projects the binding-specific address (including legacy stable key aliases)
 * onto the canonical property whose edit policy the binding must obey.
 */
export function bindingTargetToPropertyTarget(
  target: BindingTarget,
): BindablePropertyTarget {
  switch (target.kind) {
    case 'transform':
      if (
        target.field === 'minWidth' ||
        target.field === 'maxWidth' ||
        target.field === 'minHeight' ||
        target.field === 'maxHeight'
      ) {
        return {
          kind: 'component-field',
          component: 'layoutChild',
          path: [target.field],
        } as BindablePropertyTarget;
      }
      return {
        kind: 'component-field',
        component: 'transform',
        path: [target.field],
      } as BindablePropertyTarget;
    case 'appearance':
      return {
        kind: 'component-field',
        component: 'appearance',
        path: [target.field],
      };
    case 'appearance-visibility':
      return {
        kind: 'component-field',
        component: 'appearance',
        path: ['visible'],
      };
    case 'fill':
      return {
        kind: 'collection-item-field',
        component: 'fills',
        itemId: target.fillKey,
        field: target.field,
      };
    case 'stroke':
      return {
        kind: 'collection-item-field',
        component: 'strokes',
        itemId: target.strokeKey,
        field:
          target.field === 'width'
            ? 'weight'
            : target.field === 'style'
              ? 'dashPattern'
              : target.field,
      };
    case 'effect':
      if (target.field === 'offsetX' || target.field === 'offsetY') {
        return {
          kind: 'collection-item-field',
          component: 'effects',
          itemId: target.effectKey,
          field: 'offset',
          subField: target.field === 'offsetX' ? 'x' : 'y',
        };
      }
      return {
        kind: 'collection-item-field',
        component: 'effects',
        itemId: target.effectKey,
        field: target.field,
      };
    case 'cornerRadius':
      return {
        kind: 'component-field',
        component: 'cornerRadius',
        path: ['cornerRadius'],
      };
    case 'text':
      return { kind: 'text-field', field: target.field };
    case 'layout':
      return {
        kind: 'component-field',
        component: 'children',
        path: ['layout', target.field],
      } as BindablePropertyTarget;
    case 'borderSide':
      return {
        kind: 'component-field',
        component: 'strokes',
        path: ['strokes'],
      };
  }
}

/**
 * Canonical inverse used when a normalized instance override is materialized
 * back into a detached node. Legacy aliases that do not identify one property
 * never enter normalized override storage and therefore deliberately return
 * `null` here.
 */
export function propertyTargetToBindingTarget(
  target: PropertyTarget,
): BindingTarget | null {
  if (target.kind === 'text-field') {
    return isBindableTextField(target.field)
      ? { kind: 'text', field: target.field }
      : null;
  }
  if (target.kind === 'collection-item-field') {
    if (target.component === 'fills') {
      return target.field === 'paint' || target.field === 'opacity'
        ? {
            kind: 'fill',
            fillKey: target.itemId,
            field: target.field,
          }
        : null;
    }
    if (target.component === 'strokes') {
      if (target.field === 'paint' || target.field === 'opacity') {
        return {
          kind: 'stroke',
          strokeKey: target.itemId,
          field: target.field,
        };
      }
      if (target.field === 'weight') {
        return { kind: 'stroke', strokeKey: target.itemId, field: 'width' };
      }
      return target.field === 'dashPattern'
        ? { kind: 'stroke', strokeKey: target.itemId, field: 'style' }
        : null;
    }
    if ('subField' in target) {
      if (target.field !== 'offset') return null;
      return {
        kind: 'effect',
        effectKey: target.itemId,
        field: target.subField === 'x' ? 'offsetX' : 'offsetY',
      };
    }
    return target.field === 'type' ||
      target.field === 'color' ||
      target.field === 'radius' ||
      target.field === 'spread' ||
      target.field === 'blendMode'
      ? {
          kind: 'effect',
          effectKey: target.itemId,
          field: target.field,
        }
      : null;
  }
  if (target.kind !== 'component-field') return null;
  const [field, nestedField] = target.path;
  if (target.component === 'transform') {
    return field === 'width' ||
      field === 'height' ||
      field === 'x' ||
      field === 'y' ||
      field === 'rotation'
      ? { kind: 'transform', field }
      : null;
  }
  if (target.component === 'layoutChild') {
    return field === 'minWidth' ||
      field === 'maxWidth' ||
      field === 'minHeight' ||
      field === 'maxHeight'
      ? { kind: 'transform', field }
      : null;
  }
  if (target.component === 'appearance') {
    if (field === 'opacity') return { kind: 'appearance', field };
    if (field === 'visible') return { kind: 'appearance-visibility' };
    return null;
  }
  if (target.component === 'cornerRadius' && field === 'cornerRadius') {
    return { kind: 'cornerRadius', field: 'all' };
  }
  if (target.component === 'children' && field === 'layout') {
    return nestedField === 'paddingTop' ||
      nestedField === 'paddingRight' ||
      nestedField === 'paddingBottom' ||
      nestedField === 'paddingLeft' ||
      nestedField === 'gap'
      ? { kind: 'layout', field: nestedField }
      : null;
  }
  return null;
}

export function bindingTargetKey(target: BindingTarget): string {
  switch (target.kind) {
    case 'transform':
      return `transform:${target.field}`;
    case 'appearance':
      return `appearance:${target.field}`;
    case 'appearance-visibility':
      return 'appearance-visibility';
    case 'fill':
      return `fill:${target.fillKey}:${target.field}`;
    case 'stroke':
      return `stroke:${target.strokeKey}:${target.field}`;
    case 'effect':
      return `effect:${target.effectKey}:${target.field}`;
    case 'cornerRadius':
      return `cornerRadius:${target.field}`;
    case 'text':
      return `text:${target.field}`;
    case 'layout':
      return `layout:${target.field}`;
    case 'borderSide':
      return `borderSide:${target.side}:${target.aspect}`;
  }
}

// --- Field validators for parseBindingTargetKey ---

type TransformField = BindingTarget & { kind: 'transform' } extends {
  field: infer F;
}
  ? F
  : never;
type AppearanceField = BindingTarget & { kind: 'appearance' } extends {
  field: infer F;
}
  ? F
  : never;
type FillField = BindingTarget & { kind: 'fill' } extends { field: infer F }
  ? F
  : never;
type StrokeField = BindingTarget & { kind: 'stroke' } extends { field: infer F }
  ? F
  : never;
type EffectField = BindingTarget & { kind: 'effect' } extends { field: infer F }
  ? F
  : never;
type CornerRadiusField = BindingTarget & { kind: 'cornerRadius' } extends {
  field: infer F;
}
  ? F
  : never;
type LayoutField = BindingTarget & { kind: 'layout' } extends { field: infer F }
  ? F
  : never;
type BorderSideSide = BindingTarget & { kind: 'borderSide' } extends {
  side: infer S;
}
  ? S
  : never;
type BorderSideAspect = BindingTarget & { kind: 'borderSide' } extends {
  aspect: infer A;
}
  ? A
  : never;

const TRANSFORM_FIELDS = new Set<TransformField>([
  'width',
  'height',
  'x',
  'y',
  'rotation',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
]);
const APPEARANCE_FIELDS = new Set<AppearanceField>(['opacity']);
const FILL_FIELDS = new Set<FillField>(['paint', 'opacity']);
const STROKE_FIELDS = new Set<StrokeField>([
  'paint',
  'opacity',
  'width',
  'style',
]);
const EFFECT_FIELDS = new Set<EffectField>([
  'type',
  'color',
  'radius',
  'offsetX',
  'offsetY',
  'spread',
  'blendMode',
]);
const CORNER_RADIUS_FIELDS = new Set<CornerRadiusField>([
  'all',
  'topLeft',
  'topRight',
  'bottomRight',
  'bottomLeft',
]);
const TEXT_FIELDS = new Set<CanonicalTextField>(
  Object.keys(TEXT_FIELD_SCHEMA) as CanonicalTextField[],
);
const LAYOUT_FIELDS = new Set<LayoutField>([
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'gap',
]);
const BORDER_SIDE_SIDES = new Set<BorderSideSide>([
  'top',
  'right',
  'bottom',
  'left',
]);
const BORDER_SIDE_ASPECTS = new Set<BorderSideAspect>(['color', 'width']);

function validateField<T extends string>(
  value: string | undefined,
  valid: Set<T>,
  kind: string,
): T {
  if (value !== undefined && valid.has(value as T)) return value as T;
  throw new Error(`Invalid ${kind} field: ${value}`);
}

/**
 * Narrow an arbitrary `{ kind: string; field?: string }` (typically from a
 * plugin surface call where TypeScript can't enforce the type) to a typed
 * `BindingTarget`. Validates `field` against the per-kind allowed set at
 * runtime, so callers can't construct bogus targets like
 * `{ kind: 'transform', field: 'banana' }`.
 *
 * Returns `null` when:
 *   - `kind` is unknown,
 *   - `kind` requires a `field` but it's missing or invalid for the kind,
 *   - `kind` is collection-keyed (`fill`/`stroke`/`effect`) — those need an
 *     item key that the simplified `{ kind, field }` shape doesn't carry.
 *
 * Use this at trust boundaries (surface adapters, plugin entry points).
 */
export function narrowBindingTarget(raw: {
  kind: string;
  field?: string;
}): BindingTarget | null {
  const { kind, field } = raw;
  switch (kind) {
    case 'transform':
      return field !== undefined &&
        TRANSFORM_FIELDS.has(field as TransformField)
        ? { kind: 'transform', field: field as TransformField }
        : null;
    case 'appearance':
      return field !== undefined &&
        APPEARANCE_FIELDS.has(field as AppearanceField)
        ? { kind: 'appearance', field: field as AppearanceField }
        : null;
    case 'appearance-visibility':
      return { kind: 'appearance-visibility' };
    case 'cornerRadius':
      return field !== undefined &&
        CORNER_RADIUS_FIELDS.has(field as CornerRadiusField)
        ? { kind: 'cornerRadius', field: field as CornerRadiusField }
        : null;
    case 'text':
      return field !== undefined && TEXT_FIELDS.has(field as CanonicalTextField)
        ? { kind: 'text', field: field as CanonicalTextField }
        : null;
    case 'layout':
      return field !== undefined && LAYOUT_FIELDS.has(field as LayoutField)
        ? { kind: 'layout', field: field as LayoutField }
        : null;
    // fill / stroke / effect require an item key not present in this shape.
    // borderSide takes side+aspect, not a single field.
    default:
      return null;
  }
}

export function parseBindingTargetKey(key: string): BindingTarget {
  const parts = key.split(':');
  const kind = parts[0];
  switch (kind) {
    case 'transform':
      return {
        kind: 'transform',
        field: validateField(parts[1], TRANSFORM_FIELDS, 'transform'),
      };
    case 'appearance':
      return {
        kind: 'appearance',
        field: validateField(parts[1], APPEARANCE_FIELDS, 'appearance'),
      };
    case 'appearance-visibility':
      return { kind: 'appearance-visibility' };
    case 'fill':
      return {
        kind: 'fill',
        fillKey: parts[1]!,
        field: validateField(parts[2], FILL_FIELDS, 'fill'),
      };
    case 'stroke':
      return {
        kind: 'stroke',
        strokeKey: parts[1]!,
        field: validateField(parts[2], STROKE_FIELDS, 'stroke'),
      };
    case 'effect':
      return {
        kind: 'effect',
        effectKey: parts[1]!,
        field: validateField(parts[2], EFFECT_FIELDS, 'effect'),
      };
    case 'cornerRadius':
      return {
        kind: 'cornerRadius',
        field: validateField(parts[1], CORNER_RADIUS_FIELDS, 'cornerRadius'),
      };
    case 'text':
      return {
        kind: 'text',
        field: validateField(parts[1], TEXT_FIELDS, 'text'),
      };
    case 'layout':
      return {
        kind: 'layout',
        field: validateField(parts[1], LAYOUT_FIELDS, 'layout'),
      };
    case 'borderSide':
      return {
        kind: 'borderSide',
        side: validateField(parts[1], BORDER_SIDE_SIDES, 'borderSide.side'),
        aspect: validateField(
          parts[2],
          BORDER_SIDE_ASPECTS,
          'borderSide.aspect',
        ),
      };
    default:
      throw new Error(`Unknown binding target kind: ${kind}`);
  }
}

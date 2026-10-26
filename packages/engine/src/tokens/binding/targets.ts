import { TEXT_FIELD_SCHEMA, type TextField } from './textFields';
import type {
  CollectionItemFieldTarget,
  ComponentFieldTarget,
  TextFieldTarget,
} from '../../nodes/propertySchema/types';
import type { BindablePropertyTarget } from '../../nodes/propertySchema/schema';
import type { PropertyTarget } from '../../nodes/propertySchema/types';
import type { TextRange } from '../../nodes/text/textRange';

type DirectPathField<Path> = Path extends readonly [infer Field]
  ? Field
  : never;
type DirectComponentField<Component extends ComponentFieldTarget['component']> =
  DirectPathField<
    Extract<ComponentFieldTarget, { component: Component }>['path']
  >;
type CollectionField<Component extends CollectionItemFieldTarget['component']> =
  Extract<CollectionItemFieldTarget, { component: Component }>['field'];

type TransformBindingField =
  | Extract<
      DirectComponentField<'transform'>,
      'width' | 'height' | 'x' | 'y' | 'rotation'
    >
  | 'minWidth'
  | 'maxWidth'
  | 'minHeight'
  | 'maxHeight';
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
type LayoutBindingField =
  | 'paddingTop'
  | 'paddingRight'
  | 'paddingBottom'
  | 'paddingLeft'
  | 'gap'
  | 'counterAxisSpacing';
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
      range?: TextRange;
      field: FillBindingField;
      itemIndex?: number;
      stopId?: string;
    }
  | {
      kind: 'stroke';
      strokeKey: string;
      field: StrokeBindingField;
      itemIndex?: number;
      stopId?: string;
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
  | {
      kind: 'text';
      field: CanonicalTextField;
    }
  | { kind: 'layout'; field: LayoutBindingField }
  | {
      kind: 'borderSide';
      side: 'top' | 'right' | 'bottom' | 'left';
      aspect: 'color' | 'width';
    };

/** Numeric Flex container fields whose authored values scale with the node. */
export const FLEX_LAYOUT_LENGTH_BINDING_TARGETS = [
  { kind: 'layout', field: 'gap' },
  { kind: 'layout', field: 'counterAxisSpacing' },
  { kind: 'layout', field: 'paddingTop' },
  { kind: 'layout', field: 'paddingRight' },
  { kind: 'layout', field: 'paddingBottom' },
  { kind: 'layout', field: 'paddingLeft' },
] as const satisfies readonly BindingTarget[];

/** Numeric Flex item limits whose authored values scale with the child. */
export const FLEX_ITEM_BOUND_BINDING_TARGETS = [
  { kind: 'transform', field: 'minWidth' },
  { kind: 'transform', field: 'maxWidth' },
  { kind: 'transform', field: 'minHeight' },
  { kind: 'transform', field: 'maxHeight' },
] as const satisfies readonly BindingTarget[];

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
        const horizontal = target.field.endsWith('Width');
        const minimum = target.field.startsWith('min');
        return {
          kind: 'component-field',
          component: 'layoutChild',
          path: [
            'bounds',
            horizontal ? 'horizontal' : 'vertical',
            minimum ? 'min' : 'max',
          ],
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
      if (target.field === 'paint' && target.stopId !== undefined)
        return {
          kind: 'collection-item-field',
          component: 'fills',
          itemId: target.fillKey,
          ...(target.range === undefined ? {} : { range: target.range }),
          field: 'paint',
          stopId: target.stopId,
        };
      return {
        kind: 'collection-item-field',
        component: 'fills',
        itemId: target.fillKey,
        ...(target.range === undefined ? {} : { range: target.range }),
        field: target.field,
      } as BindablePropertyTarget;
    case 'stroke':
      if (target.field === 'paint' && target.stopId !== undefined)
        return {
          kind: 'collection-item-field',
          component: 'strokes',
          itemId: target.strokeKey,
          field: 'paint',
          stopId: target.stopId,
        };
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
      } as BindablePropertyTarget;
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
      return {
        kind: 'text-field',
        field: target.field,
      };
    case 'layout': {
      const path = (() => {
        switch (target.field) {
          case 'gap':
            return ['flexLayout', 'distribution', 'gap'] as const;
          case 'counterAxisSpacing':
            return ['flexLayout', 'counterAxis', 'gap'] as const;
          case 'paddingTop':
            return ['flexLayout', 'padding', 'top'] as const;
          case 'paddingRight':
            return ['flexLayout', 'padding', 'right'] as const;
          case 'paddingBottom':
            return ['flexLayout', 'padding', 'bottom'] as const;
          case 'paddingLeft':
            return ['flexLayout', 'padding', 'left'] as const;
        }
      })();
      return {
        kind: 'component-field',
        component: 'children',
        path,
      } as BindablePropertyTarget;
    }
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
      ? {
          kind: 'text',
          field: target.field,
        }
      : null;
  }
  if (target.kind === 'collection-item-field') {
    if (target.component === 'fills') {
      return target.field === 'paint' || target.field === 'opacity'
        ? {
            kind: 'fill',
            fillKey: target.itemId,
            ...(target.range === undefined ? {} : { range: target.range }),
            field: target.field,
            ...('stopId' in target ? { stopId: target.stopId } : {}),
          }
        : null;
    }
    if (target.component === 'strokes') {
      if (target.field === 'paint' || target.field === 'opacity') {
        return {
          kind: 'stroke',
          strokeKey: target.itemId,
          field: target.field,
          ...('stopId' in target ? { stopId: target.stopId } : {}),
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
  const [field] = target.path;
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
    const [root, axis, bound] = target.path;
    if (
      root !== 'bounds' ||
      (axis !== 'horizontal' && axis !== 'vertical') ||
      (bound !== 'min' && bound !== 'max')
    ) {
      return null;
    }
    const dimension = axis === 'horizontal' ? 'Width' : 'Height';
    return {
      kind: 'transform',
      field: `${bound}${dimension}` as
        | 'minWidth'
        | 'maxWidth'
        | 'minHeight'
        | 'maxHeight',
    };
  }
  if (target.component === 'appearance') {
    if (field === 'opacity') return { kind: 'appearance', field };
    if (field === 'visible') return { kind: 'appearance-visibility' };
    return null;
  }
  if (target.component === 'cornerRadius' && field === 'cornerRadius') {
    return { kind: 'cornerRadius', field: 'all' };
  }
  if (target.component === 'children' && field === 'flexLayout') {
    const [, group, leaf] = target.path;
    if (group === 'distribution' && leaf === 'gap') {
      return { kind: 'layout', field: 'gap' };
    }
    if (group === 'counterAxis' && leaf === 'gap') {
      return { kind: 'layout', field: 'counterAxisSpacing' };
    }
    if (
      group === 'padding' &&
      (leaf === 'top' ||
        leaf === 'right' ||
        leaf === 'bottom' ||
        leaf === 'left')
    ) {
      return {
        kind: 'layout',
        field:
          leaf === 'top'
            ? 'paddingTop'
            : leaf === 'right'
              ? 'paddingRight'
              : leaf === 'bottom'
                ? 'paddingBottom'
                : 'paddingLeft',
      };
    }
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
      return target.range === undefined
        ? `fill:${target.fillKey}:${target.stopId !== undefined ? `paint-stop:${JSON.stringify(target.stopId)}` : target.field}`
        : `fill-range:${JSON.stringify({ fillKey: target.fillKey, field: target.field, ...(target.stopId === undefined ? {} : { stopId: target.stopId }), range: target.range })}`;
    case 'stroke':
      return `stroke:${target.strokeKey}:${target.stopId !== undefined ? `paint-stop:${JSON.stringify(target.stopId)}` : target.field}`;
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

function parseStopIdentity(serialized: string): string {
  const stopId: unknown = JSON.parse(serialized);
  if (typeof stopId !== 'string' || stopId.length === 0)
    throw new Error('Invalid gradient stop identity');
  return stopId;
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
  'counterAxisSpacing',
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
 *   - a Fill address omits its item identity or carries an invalid range,
 *   - `kind` is stroke/effect, which this surface does not accept.
 *
 * Use this at trust boundaries (surface adapters, plugin entry points).
 */
export function narrowBindingTarget(
  raw: {
    kind: string;
    field?: string;
  } & Partial<Omit<Extract<BindingTarget, { kind: 'fill' }>, 'kind' | 'field'>>,
): BindingTarget | null {
  const { kind, field } = raw;
  switch (kind) {
    case 'fill': {
      if (
        typeof raw.fillKey !== 'string' ||
        !raw.fillKey ||
        (field !== 'paint' && field !== 'opacity') ||
        (raw.itemIndex !== undefined &&
          (!Number.isInteger(raw.itemIndex) || raw.itemIndex < 0)) ||
        (raw.stopId !== undefined &&
          (field !== 'paint' || typeof raw.stopId !== 'string' || !raw.stopId))
      )
        return null;
      const candidate: Extract<BindingTarget, { kind: 'fill' }> = {
        kind: 'fill',
        fillKey: raw.fillKey,
        field,
        ...(raw.stopId === undefined ? {} : { stopId: raw.stopId }),
        ...(raw.range === undefined ? {} : { range: raw.range }),
      };
      try {
        const parsed = parseBindingTargetKey(bindingTargetKey(candidate));
        return {
          ...parsed,
          ...(raw.itemIndex === undefined ? {} : { itemIndex: raw.itemIndex }),
        };
      } catch {
        return null;
      }
    }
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
    // Stroke and effect addresses are not accepted by this surface shape.
    // borderSide takes side+aspect, not a single field.
    default:
      return null;
  }
}

export function parseBindingTargetKey(key: string): BindingTarget {
  const parts = key.split(':');
  const kind = parts[0];
  let target: BindingTarget;
  switch (kind) {
    case 'transform':
      target = {
        kind: 'transform',
        field: validateField(parts[1], TRANSFORM_FIELDS, 'transform'),
      };
      break;
    case 'appearance':
      target = {
        kind: 'appearance',
        field: validateField(parts[1], APPEARANCE_FIELDS, 'appearance'),
      };
      break;
    case 'appearance-visibility':
      target = { kind: 'appearance-visibility' };
      break;
    case 'fill':
      if (!parts[1]) throw new Error('Invalid fill key');
      target = {
        kind: 'fill',
        fillKey: parts[1],
        field:
          parts[2] === 'paint-stop'
            ? 'paint'
            : validateField(parts[2], FILL_FIELDS, 'fill'),
        ...(parts[2] === 'paint-stop'
          ? { stopId: parseStopIdentity(parts.slice(3).join(':')) }
          : {}),
      };
      break;
    case 'stroke':
      if (!parts[1]) throw new Error('Invalid stroke key');
      target = {
        kind: 'stroke',
        strokeKey: parts[1],
        field:
          parts[2] === 'paint-stop'
            ? 'paint'
            : validateField(parts[2], STROKE_FIELDS, 'stroke'),
        ...(parts[2] === 'paint-stop'
          ? { stopId: parseStopIdentity(parts.slice(3).join(':')) }
          : {}),
      };
      break;
    case 'effect':
      if (!parts[1]) throw new Error('Invalid effect key');
      target = {
        kind: 'effect',
        effectKey: parts[1],
        field: validateField(parts[2], EFFECT_FIELDS, 'effect'),
      };
      break;
    case 'cornerRadius':
      target = {
        kind: 'cornerRadius',
        field: validateField(parts[1], CORNER_RADIUS_FIELDS, 'cornerRadius'),
      };
      break;
    case 'text':
      if (parts.length !== 2) throw new Error(`Invalid text target: ${key}`);
      target = {
        kind: 'text',
        field: validateField(parts[1], TEXT_FIELDS, 'text'),
      };
      break;
    case 'fill-range': {
      const value = JSON.parse(parts.slice(1).join(':'));
      const range = value.range;
      if (
        !range ||
        !Number.isInteger(range.from) ||
        !Number.isInteger(range.to) ||
        range.from < 0 ||
        range.to <= range.from ||
        (range.anchor !== undefined && typeof range.anchor !== 'string') ||
        (range.id !== undefined && typeof range.id !== 'string')
      )
        throw new Error(`Invalid text fill range: ${key}`);
      if (
        typeof value.fillKey !== 'string' ||
        !value.fillKey ||
        (value.stopId !== undefined &&
          (value.field !== 'paint' || typeof value.stopId !== 'string'))
      )
        throw new Error(`Invalid fill range target: ${key}`);
      target = {
        kind: 'fill',
        fillKey: value.fillKey,
        field: validateField(value.field, FILL_FIELDS, 'fill'),
        range,
        ...(value.stopId === undefined ? {} : { stopId: value.stopId }),
      };
      break;
    }
    case 'layout':
      target = {
        kind: 'layout',
        field: validateField(parts[1], LAYOUT_FIELDS, 'layout'),
      };
      break;
    case 'borderSide':
      target = {
        kind: 'borderSide',
        side: validateField(parts[1], BORDER_SIDE_SIDES, 'borderSide.side'),
        aspect: validateField(
          parts[2],
          BORDER_SIDE_ASPECTS,
          'borderSide.aspect',
        ),
      };
      break;
    default:
      throw new Error(`Unknown binding target kind: ${kind}`);
  }
  if (bindingTargetKey(target) !== key) {
    throw new Error(`Non-canonical binding target key: ${key}`);
  }
  return target;
}

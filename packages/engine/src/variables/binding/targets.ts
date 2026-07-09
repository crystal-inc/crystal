import { TEXT_FIELD_SCHEMA, type TextField } from './textFields';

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
      field:
        | 'width'
        | 'height'
        | 'x'
        | 'y'
        | 'rotation'
        | 'minWidth'
        | 'maxWidth'
        | 'minHeight'
        | 'maxHeight';
    }
  | { kind: 'appearance'; field: 'opacity' }
  | { kind: 'appearance-visibility' }
  | { kind: 'fill'; fillKey: string; field: 'paint' | 'opacity'; itemIndex?: number }
  | { kind: 'stroke'; strokeKey: string; field: 'paint' | 'opacity' | 'width'; itemIndex?: number }
  | { kind: 'effect'; effectKey: string; field: 'color' | 'radius' | 'offsetX' | 'offsetY' | 'spread'; itemIndex?: number }
  | { kind: 'cornerRadius'; field: 'all' | 'topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft' }
  | { kind: 'text'; field: TextField }
  | { kind: 'layout'; field: 'paddingTop' | 'paddingRight' | 'paddingBottom' | 'paddingLeft' | 'gap' }
  | { kind: 'borderSide'; side: 'top' | 'right' | 'bottom' | 'left'; aspect: 'color' | 'width' };

export function bindingTargetKey(target: BindingTarget): string {
  switch (target.kind) {
    case 'transform': return `transform:${target.field}`;
    case 'appearance': return `appearance:${target.field}`;
    case 'appearance-visibility': return 'appearance-visibility';
    case 'fill': return `fill:${target.fillKey}:${target.field}`;
    case 'stroke': return `stroke:${target.strokeKey}:${target.field}`;
    case 'effect': return `effect:${target.effectKey}:${target.field}`;
    case 'cornerRadius': return `cornerRadius:${target.field}`;
    case 'text': return `text:${target.field}`;
    case 'layout': return `layout:${target.field}`;
    case 'borderSide': return `borderSide:${target.side}:${target.aspect}`;
  }
}

// --- Field validators for parseBindingTargetKey ---

type TransformField = BindingTarget & { kind: 'transform' } extends { field: infer F } ? F : never;
type AppearanceField = BindingTarget & { kind: 'appearance' } extends { field: infer F } ? F : never;
type FillField = BindingTarget & { kind: 'fill' } extends { field: infer F } ? F : never;
type StrokeField = BindingTarget & { kind: 'stroke' } extends { field: infer F } ? F : never;
type EffectField = BindingTarget & { kind: 'effect' } extends { field: infer F } ? F : never;
type CornerRadiusField = BindingTarget & { kind: 'cornerRadius' } extends { field: infer F } ? F : never;
type LayoutField = BindingTarget & { kind: 'layout' } extends { field: infer F } ? F : never;
type BorderSideSide = BindingTarget & { kind: 'borderSide' } extends { side: infer S } ? S : never;
type BorderSideAspect = BindingTarget & { kind: 'borderSide' } extends { aspect: infer A } ? A : never;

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
const STROKE_FIELDS = new Set<StrokeField>(['paint', 'opacity', 'width']);
const EFFECT_FIELDS = new Set<EffectField>(['color', 'radius', 'offsetX', 'offsetY', 'spread']);
const CORNER_RADIUS_FIELDS = new Set<CornerRadiusField>(['all', 'topLeft', 'topRight', 'bottomRight', 'bottomLeft']);
const TEXT_FIELDS = new Set<TextField>(Object.keys(TEXT_FIELD_SCHEMA) as TextField[]);
const LAYOUT_FIELDS = new Set<LayoutField>(['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'gap']);
const BORDER_SIDE_SIDES = new Set<BorderSideSide>(['top', 'right', 'bottom', 'left']);
const BORDER_SIDE_ASPECTS = new Set<BorderSideAspect>(['color', 'width']);

function validateField<T extends string>(value: string | undefined, valid: Set<T>, kind: string): T {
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
export function narrowBindingTarget(raw: { kind: string; field?: string }): BindingTarget | null {
  const { kind, field } = raw;
  switch (kind) {
    case 'transform':
      return field !== undefined && TRANSFORM_FIELDS.has(field as TransformField)
        ? { kind: 'transform', field: field as TransformField }
        : null;
    case 'appearance':
      return field !== undefined && APPEARANCE_FIELDS.has(field as AppearanceField)
        ? { kind: 'appearance', field: field as AppearanceField }
        : null;
    case 'appearance-visibility':
      return { kind: 'appearance-visibility' };
    case 'cornerRadius':
      return field !== undefined && CORNER_RADIUS_FIELDS.has(field as CornerRadiusField)
        ? { kind: 'cornerRadius', field: field as CornerRadiusField }
        : null;
    case 'text':
      return field !== undefined && TEXT_FIELDS.has(field as TextField)
        ? { kind: 'text', field: field as TextField }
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
    case 'transform': return { kind: 'transform', field: validateField(parts[1], TRANSFORM_FIELDS, 'transform') };
    case 'appearance': return { kind: 'appearance', field: validateField(parts[1], APPEARANCE_FIELDS, 'appearance') };
    case 'appearance-visibility': return { kind: 'appearance-visibility' };
    case 'fill': return { kind: 'fill', fillKey: parts[1]!, field: validateField(parts[2], FILL_FIELDS, 'fill') };
    case 'stroke': return { kind: 'stroke', strokeKey: parts[1]!, field: validateField(parts[2], STROKE_FIELDS, 'stroke') };
    case 'effect': return { kind: 'effect', effectKey: parts[1]!, field: validateField(parts[2], EFFECT_FIELDS, 'effect') };
    case 'cornerRadius': return { kind: 'cornerRadius', field: validateField(parts[1], CORNER_RADIUS_FIELDS, 'cornerRadius') };
    case 'text': return { kind: 'text', field: validateField(parts[1], TEXT_FIELDS, 'text') };
    case 'layout': return { kind: 'layout', field: validateField(parts[1], LAYOUT_FIELDS, 'layout') };
    case 'borderSide': return {
      kind: 'borderSide',
      side: validateField(parts[1], BORDER_SIDE_SIDES, 'borderSide.side'),
      aspect: validateField(parts[2], BORDER_SIDE_ASPECTS, 'borderSide.aspect'),
    };
    default: throw new Error(`Unknown binding target kind: ${kind}`);
  }
}

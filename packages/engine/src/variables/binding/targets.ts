export type BindingTarget =
  | { kind: 'transform'; field: 'width' | 'height' | 'x' | 'y' }
  | { kind: 'appearance'; field: 'opacity' }
  | { kind: 'appearance-visibility' }
  | { kind: 'fill'; fillKey: string; field: 'paint' | 'opacity' }
  | { kind: 'stroke'; strokeKey: string; field: 'paint' | 'opacity' | 'width' }
  | { kind: 'effect'; effectKey: string; field: 'color' | 'radius' | 'offsetX' | 'offsetY' | 'spread' }
  | { kind: 'cornerRadius'; field: 'all' | 'topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft' }
  | { kind: 'text'; field: 'content' | 'fontSize' | 'fontWeight' | 'lineHeight' | 'letterSpacing' | 'fontFamily' | 'textCase' | 'textDecoration' | 'paragraphSpacing' };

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
  }
}

// --- Field validators for parseBindingTargetKey ---

type TransformField = BindingTarget & { kind: 'transform' } extends { field: infer F } ? F : never;
type AppearanceField = BindingTarget & { kind: 'appearance' } extends { field: infer F } ? F : never;
type FillField = BindingTarget & { kind: 'fill' } extends { field: infer F } ? F : never;
type StrokeField = BindingTarget & { kind: 'stroke' } extends { field: infer F } ? F : never;
type EffectField = BindingTarget & { kind: 'effect' } extends { field: infer F } ? F : never;
type CornerRadiusField = BindingTarget & { kind: 'cornerRadius' } extends { field: infer F } ? F : never;
type TextField = BindingTarget & { kind: 'text' } extends { field: infer F } ? F : never;

const TRANSFORM_FIELDS = new Set<TransformField>(['width', 'height', 'x', 'y']);
const APPEARANCE_FIELDS = new Set<AppearanceField>(['opacity']);
const FILL_FIELDS = new Set<FillField>(['paint', 'opacity']);
const STROKE_FIELDS = new Set<StrokeField>(['paint', 'opacity', 'width']);
const EFFECT_FIELDS = new Set<EffectField>(['color', 'radius', 'offsetX', 'offsetY', 'spread']);
const CORNER_RADIUS_FIELDS = new Set<CornerRadiusField>(['all', 'topLeft', 'topRight', 'bottomRight', 'bottomLeft']);
const TEXT_FIELDS = new Set<TextField>(['content', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'fontFamily', 'textCase', 'textDecoration', 'paragraphSpacing']);

function validateField<T extends string>(value: string | undefined, valid: Set<T>, kind: string): T {
  if (value !== undefined && valid.has(value as T)) return value as T;
  throw new Error(`Invalid ${kind} field: ${value}`);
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
    default: throw new Error(`Unknown binding target kind: ${kind}`);
  }
}

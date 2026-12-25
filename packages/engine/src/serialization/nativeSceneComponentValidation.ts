import { ENDPOINT_STYLES, type NodeType, type SubPath } from '../nodes/types';
import { getPropertyDefinition } from '../nodes/propertySchema/accessors';
import type { PropertyTarget } from '../nodes/propertySchema/types';
import {
  parseBindingTargetKey,
  propertyTargetToBindingTarget,
} from '../tokens/binding/targets';
import type { ExportResourceLimits } from '../export/ExportPlan';
import { isPersistableSkew, MAX_ABS_SKEW_DEG } from '../geometry/affine';
import { FLEX_LAYOUT_CONTRACT } from '../layout/flex';
import {
  RADIAL_MAX_POINT_COUNT,
  RADIAL_MIN_POINT_COUNT,
} from '../geometry/radialShape';
import {
  isPersistableInnerRatio,
  isValidRadialPointCount,
  RADIAL_MAX_INNER_RATIO,
  RADIAL_MIN_INNER_RATIO,
} from '../nodes/radialShape';
import {
  MAX_BEHAVIOR_ENTRIES_PER_NODE,
  repairBehaviorEntry,
  type BehaviorEntry,
} from '../nodes/behavior';
import {
  BLEND_MODES,
  EFFECT_TYPES,
  IMAGE_ADJUSTMENT_ORDER,
  validateProgramUsage,
} from '@repo/paint';
import { CORNER_KEYS, SIDE_KEYS } from '@repo/shared';
import {
  repairPrototypeComponent,
  repairPrototypeField,
  type PrototypeRepair,
} from '../nodes/prototype';
import {
  NATIVE_SCENE_SNAPSHOT_LIMITS,
  type NativeSceneNodeComponentsSnapshot,
  type NativeSceneNodeSnapshot,
} from './nativeSceneSnapshotTypes';
import { validateText } from './nativeSceneTextValidation';
import {
  assertArray,
  assertBoolean,
  assertEnum,
  assertExactKeys,
  assertNonEmptyString,
  assertNumber,
  assertPlainObject,
  assertRequiredKeys,
  assertString,
  validateRgba,
} from './nativeSceneValidationPrimitives';

export {
  assertExactKeys,
  assertNonEmptyString,
  assertPlainObject,
} from './nativeSceneValidationPrimitives';

export const NODE_TYPES = new Set<NodeType>([
  'frame',
  'group',
  'rect',
  'ellipse',
  'polygon',
  'star',
  'text',
  'line',
  'arrow',
  'image',
  'path',
  'slice',
  'section',
]);

/**
 * Every field of `ExportResourceLimits`, keyed by the interface itself so
 * adding a ceiling without extending the snapshot contract is a compile error
 * rather than a document the codec silently rejects at runtime.
 */
const EXPORT_RESOURCE_LIMIT_FIELDS: Record<
  keyof Required<ExportResourceLimits>,
  true
> = {
  maxBytes: true,
  maxPixels: true,
  maxMs: true,
};

const EXPORT_RESOURCE_LIMIT_KEYS = Object.keys(
  EXPORT_RESOURCE_LIMIT_FIELDS,
) as readonly (keyof ExportResourceLimits)[];

function validatePropertyTarget(value: unknown, label: string): void {
  assertPlainObject(value, label);
  switch (value.kind) {
    case 'node-field':
      assertExactKeys(value, new Set(['kind', 'field']), label);
      if (value.field !== 'name')
        throw new Error(`${label} is not a canonical property target`);
      break;
    case 'component-field':
      assertExactKeys(value, new Set(['kind', 'component', 'path']), label);
      assertNonEmptyString(value.component, `${label}.component`);
      assertArray(value.path, `${label}.path`);
      if (value.path.length < 1 || value.path.length > 4)
        throw new Error(`${label} is not a canonical property target`);
      value.path.forEach((field, index) =>
        assertNonEmptyString(field, `${label}.path[${index}]`),
      );
      break;
    case 'collection-item-field': {
      const hasSubField = Object.hasOwn(value, 'subField');
      const hasStopId = Object.hasOwn(value, 'stopId');
      assertExactKeys(
        value,
        new Set([
          'kind',
          'component',
          'itemId',
          'field',
          'range',
          ...(hasSubField ? ['subField'] : []),
          ...(hasStopId ? ['stopId'] : []),
        ]),
        label,
      );
      assertNonEmptyString(value.component, `${label}.component`);
      assertNonEmptyString(value.itemId, `${label}.itemId`);
      assertNonEmptyString(value.field, `${label}.field`);
      if (hasSubField)
        assertNonEmptyString(value.subField, `${label}.subField`);
      if (value.range !== undefined) {
        if (value.component !== 'fills')
          throw new Error(`${label}.range requires fills`);
        validatePropertyTarget(
          { kind: 'text-field', field: 'fills', range: value.range },
          label,
        );
      }
      if (hasStopId) {
        if (
          (value.component !== 'fills' && value.component !== 'strokes') ||
          value.field !== 'paint' ||
          hasSubField
        )
          throw new Error(`${label}.stopId requires a fill or stroke paint`);
        assertNonEmptyString(value.stopId, `${label}.stopId`);
      }
      break;
    }
    case 'text-field':
      assertExactKeys(value, new Set(['kind', 'field', 'range']), label);
      assertNonEmptyString(value.field, `${label}.field`);
      if (value.range !== undefined) {
        if (value.field !== 'fills')
          throw new Error(`${label}.range requires a text fills property`);
        assertPlainObject(value.range, `${label}.range`);
        assertExactKeys(
          value.range,
          new Set(['from', 'to', 'anchor', 'id']),
          `${label}.range`,
        );
        assertNumber(value.range.from, `${label}.range.from`);
        assertNumber(value.range.to, `${label}.range.to`);
        if (
          !Number.isInteger(value.range.from) ||
          !Number.isInteger(value.range.to) ||
          value.range.from < 0 ||
          value.range.to <= value.range.from
        ) {
          throw new Error(`${label}.range is not a non-empty PM range`);
        }
        if (value.range.id !== undefined)
          assertNonEmptyString(value.range.id, `${label}.range.id`);
        if (value.range.anchor !== undefined)
          assertString(value.range.anchor, `${label}.range.anchor`);
      }
      break;
    default:
      throw new Error(`${label} is not a canonical property target`);
  }

  try {
    const definition = getPropertyDefinition(
      value as unknown as PropertyTarget,
    );
    if (!definition)
      throw new Error(
        'Property target does not resolve to a schema definition',
      );
  } catch (cause) {
    throw new Error(`${label} is not a canonical property target`, { cause });
  }
}

function validateOverrideValueSource(value: unknown, label: string): void {
  assertPlainObject(value, label);
  assertExactKeys(value, new Set(['source', 'subField', 'modifier']), label);
  assertRequiredKeys(value, ['source'], label);
  assertString(value.source, `${label}.source`);
  if (value.subField !== undefined)
    assertNonEmptyString(value.subField, `${label}.subField`);
  if (value.modifier !== undefined) {
    const modifierLabel = `${label}.modifier`;
    assertPlainObject(value.modifier, modifierLabel);
    assertString(value.modifier.type, `${modifierLabel}.type`);
    const isMix = value.modifier.type === 'mix';
    assertEnum(
      value.modifier.type,
      ['lighten', 'darken', 'alpha', 'mix'],
      `${modifierLabel}.type`,
    );
    assertExactKeys(
      value.modifier,
      new Set(['type', 'value', 'space', ...(isMix ? ['color'] : [])]),
      modifierLabel,
    );
    assertString(value.modifier.value, `${modifierLabel}.value`);
    assertEnum(
      value.modifier.space,
      ['srgb', 'hsl', 'lch', 'p3'],
      `${modifierLabel}.space`,
    );
    if (isMix) assertString(value.modifier.color, `${modifierLabel}.color`);
  }
}

function validateInstanceOverrideValue(
  value: unknown,
  label: string,
  property: PropertyTarget,
): void {
  assertPlainObject(value, label);
  assertString(value.kind, `${label}.kind`);
  if (value.kind === 'absent') {
    assertExactKeys(value, new Set(['kind']), label);
    return;
  }
  assertEnum(value.kind, ['value', 'absent'], `${label}.kind`);
  assertExactKeys(value, new Set(['kind', 'value', 'valueSource']), label);
  assertRequiredKeys(value, ['kind', 'value'], label);
  if (value.valueSource !== undefined) {
    if (propertyTargetToBindingTarget(property) === null) {
      throw new Error(`${label}.valueSource targets a non-bindable property`);
    }
    validateOverrideValueSource(value.valueSource, `${label}.valueSource`);
  }
  if (
    property.kind === 'component-field' &&
    property.component === 'prototype'
  ) {
    const [repair] = repairPrototypeField(
      property.path[0],
      value.value,
    ).repairs;
    if (repair) throw prototypeRepairError(repair, label);
  }
}

/**
 * One entry of `instanceOverrides.properties` exactly as a snapshot must hold
 * it: `{ layerPath, property, value }` with a non-empty-string `layerPath`, a
 * canonical property target (one the property schema resolves) and an
 * override value that fits it. Throws an `Error` naming `label` otherwise.
 * Writers that accept an override from outside (the `.crystal` format) run it
 * so they refuse what the renderer would refuse.
 */
export function validateInstanceOverride(value: unknown, label: string): void {
  assertPlainObject(value, label);
  assertExactKeys(value, new Set(['layerPath', 'property', 'value']), label);
  assertArray(value.layerPath, `${label}.layerPath`);
  value.layerPath.forEach((id, pathIndex) =>
    assertNonEmptyString(id, `${label}.layerPath[${pathIndex}]`),
  );
  validatePropertyTarget(value.property, `${label}.property`);
  validateInstanceOverrideValue(
    value.value,
    `${label}.value`,
    value.property as unknown as PropertyTarget,
  );
}

const COMPONENT_FIELD_KEYS: Record<
  Exclude<keyof NativeSceneNodeComponentsSnapshot, 'text'>,
  ReadonlySet<string>
> = {
  transform: new Set([
    'x',
    'y',
    'width',
    'height',
    'rotation',
    'skew',
    'flipHorizontal',
  ]),
  appearance: new Set(['opacity', 'visible', 'locked', 'blendMode']),
  fills: new Set(['fills']),
  strokes: new Set(['strokes']),
  effects: new Set(['effects']),
  cornerRadius: new Set(['cornerRadius']),
  cornerSmoothing: new Set(['cornerSmoothing']),
  radialShape: new Set(['pointCount', 'innerRatio']),
  children: new Set(['clipContent', 'flexLayout']),
  layoutChild: new Set(['sizing', 'participation', 'bounds', 'wrapBasis']),
  constraints: new Set(['horizontal', 'vertical']),
  layoutGrids: new Set(['grids']),
  points: new Set(['points']),
  endpoints: new Set(['start', 'end']),
  image: new Set(['src', 'fit', 'adjustments', 'cropTransform', 'tileScale']),
  path: new Set(['subPaths', 'fillRule']),
  exportSettings: new Set(['settings']),
  behavior: new Set(['entries']),
  prototype: new Set(['interactions', 'flowStart']),
  componentSet: new Set(['defaultVariantId', 'variantAxes']),
  componentVariant: new Set(['coordinates']),
  componentLayer: new Set(['id']),
  instance: new Set(['componentSetId', 'variantId', 'interactiveVariants']),
  instanceOverrides: new Set(['properties']),
  componentPropertyDefs: new Set(['definitions']),
  componentPropertyRefs: new Set(['visible', 'characters', 'mainComponent']),
  componentProperties: new Set(['values']),
  valueSources: new Set(['sources']),
  themeOverrides: new Set(['overrides']),
};

/**
 * The closed set of component keys a snapshot node may carry, DERIVED from
 * `COMPONENT_FIELD_KEYS` rather than re-listed. `COMPONENT_FIELD_KEYS` is
 * exhaustiveness-checked against the snapshot type, so a new component becomes
 * a compile error in exactly one place and flows into this set for free.
 * `text` is the one key that record excludes (its fields are validated by
 * `validateText`, not by a flat key set), so it is re-added here: a typo would
 * fail the `keyof` cast below.
 */
const COMPONENT_KEYS: ReadonlySet<keyof NativeSceneNodeComponentsSnapshot> =
  new Set([
    ...(Object.keys(COMPONENT_FIELD_KEYS) as readonly Exclude<
      keyof NativeSceneNodeComponentsSnapshot,
      'text'
    >[]),
    'text' satisfies keyof NativeSceneNodeComponentsSnapshot,
  ]);

// Blend modes are enumerated from `@repo/paint`'s own runtime projection of the
// `BlendMode` union, so a mode added to the paint model can never leave the
// snapshot's closed enumeration behind. Re-listing them here is what let
// `linear-burn` become a document the codec rejected at runtime.

// Image handles are SHA-256 (64 lowercase hex). Documents written before that
// carry the 40-hex FNV-1a handle, which stays a legal key.
const IMAGE_CONTENT_HASH_PATTERN = /^(?:[a-f0-9]{64}|[a-f0-9]{40})$/;

/**
 * Whether a value is a legal image handle for this codec.
 *
 * Exported because a PRODUCER needs it. Anything that mints an `imageHash` (an importer, a
 * generator's compiler) otherwise learns the grammar only when `parseNativeSceneSnapshot` rejects
 * the finished document, which is far downstream of where the mistake was made.
 */
export function isImageContentHash(value: unknown): value is string {
  return typeof value === 'string' && IMAGE_CONTENT_HASH_PATTERN.test(value);
}

/**
 * The optional raster knobs an image carries. Identical on the `image` NODE
 * component and on an image FILL, so both paths validate through here: the two
 * differ only in their fit enum (`ImageFit` has `contain`/`cover`,
 * `ImageScaleMode` does not).
 */
function validateImageRasterOptions(
  value: Record<string, unknown>,
  label: string,
): void {
  if (value.cropTransform !== undefined)
    validateNumberTuple(value.cropTransform, 6, `${label}.cropTransform`);
  if (value.tileScale !== undefined)
    if (typeof value.tileScale !== 'number' || value.tileScale <= 0)
      throw new Error(`${label}.tileScale must be positive`);
  if (value.adjustments !== undefined) {
    assertPlainObject(value.adjustments, `${label}.adjustments`);
    const adjustments = value.adjustments;
    assertExactKeys(
      adjustments,
      new Set(IMAGE_ADJUSTMENT_ORDER),
      `${label}.adjustments`,
    );
    IMAGE_ADJUSTMENT_ORDER.forEach((field) => {
      assertNumber(adjustments[field], `${label}.adjustments.${field}`);
      const amount = adjustments[field] as number;
      if (amount < -1 || amount > 1)
        throw new Error(
          `${label}.adjustments.${field} must be in the range [-1, 1]`,
        );
    });
  }
}

/**
 * A program usage (paint or effect) is checked by `@repo/paint`'s one usage validator, the
 * same check `.crystal` parsing and the plugin write path run, so no boundary admits a usage
 * another refuses. Which names exist belongs to the definition in the resource bundle.
 */
function assertProgramUsage(
  value: Record<string, unknown>,
  kind: 'paint' | 'effect',
  label: string,
): void {
  const result =
    kind === 'paint'
      ? validateProgramUsage(value, 'paint')
      : validateProgramUsage(value, 'effect');
  if (!result.ok) throw new Error(`${label}.${result.errors[0]}`);
}

function validatePaint(value: unknown, label: string): void {
  assertPlainObject(value, label);
  assertString(value.type, `${label}.type`);
  if (value.type === 'solid') {
    assertExactKeys(value, new Set(['type', 'color']), label);
    validateRgba(value.color, `${label}.color`);
    return;
  }
  if (value.type === 'program') {
    assertExactKeys(value, new Set(['type', 'programId', 'inputs']), label);
    assertProgramUsage(value, 'paint', label);
    return;
  }
  if (value.type === 'image') {
    assertExactKeys(
      value,
      new Set([
        'type',
        'imageHash',
        'scaleMode',
        'adjustments',
        'cropTransform',
        'tileScale',
      ]),
      label,
    );
    assertNonEmptyString(value.imageHash, `${label}.imageHash`);
    if (!IMAGE_CONTENT_HASH_PATTERN.test(value.imageHash))
      throw new Error(`${label}.imageHash is not a valid content hash`);
    assertEnum(
      value.scaleMode,
      ['fill', 'fit', 'crop', 'tile'],
      `${label}.scaleMode`,
    );
    validateImageRasterOptions(value, label);
    return;
  }
  assertEnum(
    value.type,
    [
      'linear-gradient',
      'radial-gradient',
      'angular-gradient',
      'diamond-gradient',
    ],
    `${label}.type`,
  );
  const gradientKeys =
    value.type === 'linear-gradient'
      ? ['type', 'stops', 'angle', 'transform']
      : value.type === 'angular-gradient'
        ? ['type', 'stops', 'center', 'angle', 'transform']
        : ['type', 'stops', 'center', 'radius', 'transform'];
  assertExactKeys(value, new Set(gradientKeys), label);
  assertArray(value.stops, `${label}.stops`);
  let previousPosition = Number.NEGATIVE_INFINITY;
  value.stops.forEach((stop, index) => {
    const stopLabel = `${label}.stops[${index}]`;
    assertPlainObject(stop, stopLabel);
    assertExactKeys(stop, new Set(['id', 'position', 'color']), stopLabel);
    // `ColorStop.id` is the paint model's interaction-stable stop identity. It
    // is carried verbatim through the snapshot and dropped only when hashing
    // (see `hashNativeSceneSnapshot`).
    assertNonEmptyString(stop.id, `${stopLabel}.id`);
    assertNumber(stop.position, `${stopLabel}.position`);
    if (stop.position < 0 || stop.position > 1)
      throw new Error(`${stopLabel}.position must be in the range [0, 1]`);
    if (stop.position < previousPosition)
      throw new Error(`${label}.stops must be in ascending position order`);
    previousPosition = stop.position;
    validateRgba(stop.color, `${stopLabel}.color`);
  });
  if (value.angle !== undefined) assertNumber(value.angle, `${label}.angle`);
  if (value.center !== undefined)
    validatePoint(value.center, `${label}.center`);
  if (value.radius !== undefined)
    validatePoint(value.radius, `${label}.radius`);
  if (value.transform !== undefined)
    validateNumberTuple(value.transform, 6, `${label}.transform`);
  if (
    (value.type === 'linear-gradient' || value.type === 'angular-gradient') &&
    value.angle === undefined
  )
    throw new Error(`${label}.angle is required`);
  if (value.type !== 'linear-gradient' && value.center === undefined)
    throw new Error(`${label}.center is required`);
  if (
    (value.type === 'radial-gradient' || value.type === 'diamond-gradient') &&
    value.radius === undefined
  ) {
    throw new Error(`${label}.radius is required`);
  }
}

function validatePoint(value: unknown, label: string): void {
  assertPlainObject(value, label);
  assertExactKeys(value, new Set(['x', 'y']), label);
  assertNumber(value.x, `${label}.x`);
  assertNumber(value.y, `${label}.y`);
}

/** Validates canonical path geometry shared by the document format and native snapshots. */
export function validatePathSubPaths(
  value: unknown,
  label: string,
): asserts value is SubPath[] {
  assertArray(value, label);
  let vertexCount = 0;
  value.forEach((subPath, subPathIndex) => {
    const subPathLabel = `${label}[${subPathIndex}]`;
    assertPlainObject(subPath, subPathLabel);
    assertExactKeys(subPath, new Set(['vertices', 'closed']), subPathLabel);
    assertBoolean(subPath.closed, `${subPathLabel}.closed`);
    assertArray(subPath.vertices, `${subPathLabel}.vertices`);
    vertexCount += subPath.vertices.length;
    if (vertexCount > NATIVE_SCENE_SNAPSHOT_LIMITS.maxPathVertices)
      throw new Error(`${label} has too many vertices`);
    subPath.vertices.forEach((vertex, vertexIndex) => {
      const vertexLabel = `${subPathLabel}.vertices[${vertexIndex}]`;
      assertPlainObject(vertex, vertexLabel);
      assertExactKeys(
        vertex,
        new Set(['x', 'y', 'handleIn', 'handleOut', 'vertexType']),
        vertexLabel,
      );
      assertNumber(vertex.x, `${vertexLabel}.x`);
      assertNumber(vertex.y, `${vertexLabel}.y`);
      if (vertex.handleIn !== null)
        validatePoint(vertex.handleIn, `${vertexLabel}.handleIn`);
      if (vertex.handleOut !== null)
        validatePoint(vertex.handleOut, `${vertexLabel}.handleOut`);
      assertEnum(
        vertex.vertexType,
        ['straight', 'mirrored', 'asymmetric', 'disconnected'],
        `${vertexLabel}.vertexType`,
      );
    });
  });
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Complete short vertices from .crystal and older live graphs before validation. */
export function withPathSubPathDefaults(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((subPath: unknown) => {
    if (!isRecord(subPath)) return subPath;
    const { closed = false, vertices } = subPath;
    if (!Array.isArray(vertices)) return { ...subPath, closed };
    return {
      ...subPath,
      closed,
      vertices: vertices.map((vertex: unknown) => {
        if (!isRecord(vertex)) return vertex;
        const { handleIn = null, handleOut = null, vertexType } = vertex;
        if (
          handleIn === vertex.handleIn &&
          handleOut === vertex.handleOut &&
          vertexType !== undefined
        )
          return vertex;
        const defaultType =
          handleIn === null && handleOut === null ? 'straight' : 'disconnected';
        return {
          ...vertex,
          handleIn,
          handleOut,
          vertexType: vertexType === undefined ? defaultType : vertexType,
        };
      }),
    };
  });
}

function validateNumberTuple(
  value: unknown,
  length: number,
  label: string,
): void {
  assertArray(value, label);
  if (value.length !== length)
    throw new Error(`${label} must contain ${length} numbers`);
  value.forEach((item, index) => assertNumber(item, `${label}[${index}]`));
}

export function validateFill(value: unknown, label: string): void {
  assertPlainObject(value, label);
  assertExactKeys(
    value,
    new Set(['referenceId', 'paint', 'opacity', 'visible', 'blendMode']),
    label,
  );
  assertRequiredKeys(value, ['paint', 'opacity', 'visible'], label);
  validatePaint(value.paint, `${label}.paint`);
  assertNumber(value.opacity, `${label}.opacity`);
  assertBoolean(value.visible, `${label}.visible`);
  if (value.referenceId !== undefined)
    assertNonEmptyString(value.referenceId, `${label}.referenceId`);
  if (value.blendMode !== undefined)
    assertEnum(value.blendMode, BLEND_MODES, `${label}.blendMode`);
}

/** A single side width: finite and non-negative. */
function validateStrokeWidth(value: unknown, label: string): void {
  assertNumber(value, label);
  if (!Number.isFinite(value) || value < 0)
    throw new Error(`${label} must be a finite non-negative number`);
}

/**
 * `StrokeWeight`: the closed two-variant union `@repo/paint` defines. Stored
 * verbatim (never normalized to per-side, never collapsed to a scalar) so the
 * snapshot preserves what the author meant.
 */
function validateStrokeWeight(value: unknown, label: string): void {
  assertPlainObject(value, label);
  assertString(value.kind, `${label}.kind`);
  if (value.kind === 'uniform') {
    assertExactKeys(value, new Set(['kind', 'value']), label);
    validateStrokeWidth(value.value, `${label}.value`);
    return;
  }
  assertEnum(value.kind, ['uniform', 'per-side'], `${label}.kind`);
  assertExactKeys(value, new Set(['kind', 'values']), label);
  assertPlainObject(value.values, `${label}.values`);
  const values = value.values;
  assertExactKeys(values, new Set(SIDE_KEYS), `${label}.values`);
  assertRequiredKeys(values, SIDE_KEYS, `${label}.values`);
  for (const side of SIDE_KEYS)
    validateStrokeWidth(values[side], `${label}.values.${side}`);
}

/**
 * `CornerRadius`: the `CornerValue<number>` union `@repo/shared` defines, the
 * corner-axis sibling of `StrokeWeight`. Stored verbatim (never expanded to
 * per-corner, never collapsed to a scalar) so the snapshot preserves what the
 * author meant. There is no legacy 4-tuple or bare-number compatibility path:
 * a snapshot carries the discriminated union or it is rejected.
 */
function validateCornerRadius(value: unknown, label: string): void {
  assertPlainObject(value, label);
  assertString(value.kind, `${label}.kind`);
  if (value.kind === 'uniform') {
    assertExactKeys(value, new Set(['kind', 'value']), label);
    assertNumber(value.value, `${label}.value`);
    return;
  }
  assertEnum(value.kind, ['uniform', 'per-corner'], `${label}.kind`);
  assertExactKeys(value, new Set(['kind', 'values']), label);
  assertPlainObject(value.values, `${label}.values`);
  const values = value.values;
  assertExactKeys(values, new Set(CORNER_KEYS), `${label}.values`);
  assertRequiredKeys(values, CORNER_KEYS, `${label}.values`);
  for (const corner of CORNER_KEYS)
    assertNumber(values[corner], `${label}.values.${corner}`);
}

function validateStroke(value: unknown, label: string): void {
  assertPlainObject(value, label);
  assertExactKeys(
    value,
    new Set([
      'referenceId',
      'paint',
      'weight',
      'opacity',
      'position',
      'visible',
      'blendMode',
      'dashPattern',
      'dashCap',
      'dashOffset',
    ]),
    label,
  );
  assertRequiredKeys(
    value,
    ['paint', 'weight', 'opacity', 'position', 'visible'],
    label,
  );
  validatePaint(value.paint, `${label}.paint`);
  validateStrokeWeight(value.weight, `${label}.weight`);
  assertNumber(value.opacity, `${label}.opacity`);
  assertEnum(
    value.position,
    ['inside', 'outside', 'center'],
    `${label}.position`,
  );
  assertBoolean(value.visible, `${label}.visible`);
  if (value.referenceId !== undefined)
    assertNonEmptyString(value.referenceId, `${label}.referenceId`);
  if (value.blendMode !== undefined)
    assertEnum(value.blendMode, BLEND_MODES, `${label}.blendMode`);
  if (value.dashPattern !== undefined) {
    assertArray(value.dashPattern, `${label}.dashPattern`);
    value.dashPattern.forEach((item, index) =>
      assertNumber(item, `${label}.dashPattern[${index}]`),
    );
  }
  if (value.dashCap !== undefined)
    assertEnum(value.dashCap, ['butt', 'round', 'square'], `${label}.dashCap`);
  if (value.dashOffset !== undefined)
    assertNumber(value.dashOffset, `${label}.dashOffset`);
}

function validateEffect(value: unknown, label: string): void {
  assertPlainObject(value, label);
  if (value.type === 'program') {
    assertExactKeys(
      value,
      new Set(['referenceId', 'type', 'programId', 'inputs', 'visible']),
      label,
    );
    assertRequiredKeys(
      value,
      ['type', 'programId', 'inputs', 'visible'],
      label,
    );
    assertProgramUsage(value, 'effect', label);
    if (value.referenceId !== undefined)
      assertNonEmptyString(value.referenceId, `${label}.referenceId`);
    return;
  }
  assertExactKeys(
    value,
    new Set([
      'referenceId',
      'type',
      'visible',
      'color',
      'offset',
      'radius',
      'spread',
      'blendMode',
    ]),
    label,
  );
  assertRequiredKeys(value, ['type', 'visible', 'radius'], label);
  // The canonical list, not a copy of it: a snapshot must accept exactly the
  // effect types the model defines, and a hand-written duplicate here would
  // reject a newly added one at serialization time with nothing to point at.
  assertEnum(value.type, EFFECT_TYPES, `${label}.type`);
  assertBoolean(value.visible, `${label}.visible`);
  assertNumber(value.radius, `${label}.radius`);
  if (value.referenceId !== undefined)
    assertNonEmptyString(value.referenceId, `${label}.referenceId`);
  if (value.color !== undefined) validateRgba(value.color, `${label}.color`);
  if (value.offset !== undefined)
    validatePoint(value.offset, `${label}.offset`);
  if (value.spread !== undefined) assertNumber(value.spread, `${label}.spread`);
  if (value.blendMode !== undefined)
    assertEnum(value.blendMode, BLEND_MODES, `${label}.blendMode`);
}

/**
 * The `behavior` component's payload at the native snapshot boundary. This
 * boundary owns the per-node entry cap and entry-id uniqueness (the Yjs row
 * helpers deliberately do not). An entry is accepted only when
 * `repairBehaviorEntry` would return it unchanged: anything it would drop or
 * normalize (an unknown key, an explicitly `undefined` field, an invalid or
 * untrimmed description, a dropped or clamped param) is rejected.
 * `navigate.frameId` is deliberately not a referenced node id: a dangling
 * target is allowed and reported by the panel.
 */
export function validateBehaviorPayload(
  value: Record<string, unknown>,
  label: string,
): void {
  const entries = value.entries;
  assertArray(entries, `${label}.entries`);
  if (entries.length > MAX_BEHAVIOR_ENTRIES_PER_NODE) {
    throw new Error(
      `${label}.entries has too many entries (${entries.length} > ${MAX_BEHAVIOR_ENTRIES_PER_NODE})`,
    );
  }
  const seen = new Set<string>();
  entries.forEach((raw, index) => {
    const entryLabel = `${label}.entries[${index}]`;
    const repaired = repairBehaviorEntry(raw);
    if (
      repaired === null ||
      repaired.repairs.length > 0 ||
      !isUnnormalizedBehaviorEntry(raw, repaired.entry)
    ) {
      throw new Error(`${entryLabel} is not a valid behavior entry`);
    }
    const { entry } = repaired;
    if (seen.has(entry.id)) {
      throw new Error(`${label}.entries has duplicate id "${entry.id}"`);
    }
    seen.add(entry.id);
  });
}

/** True when the validated entry, and each of its params, kept every own key of the raw value. */
function isUnnormalizedBehaviorEntry(
  raw: unknown,
  entry: BehaviorEntry,
): boolean {
  try {
    if (Object.keys(raw as object).length !== Object.keys(entry).length)
      return false;
    const rawParams = (raw as { params?: unknown }).params;
    if (entry.params === undefined) return true;
    if (!Array.isArray(rawParams) || rawParams.length !== entry.params.length)
      return false;
    return entry.params.every(
      (param, index) =>
        Object.keys(rawParams[index] as object).length ===
        Object.keys(param).length,
    );
  } catch {
    return false;
  }
}

/**
 * The `prototype` component's payload at the native snapshot boundary: it is
 * accepted only when `repairPrototypeComponent` would return it unchanged and
 * non-empty. A target `frameId` is a soft reference, not a referenced node id.
 */
export function validatePrototypePayload(
  value: Record<string, unknown>,
  label: string,
): void {
  const { component, repairs } = repairPrototypeComponent(value);
  if (repairs[0]) throw prototypeRepairError(repairs[0], label);
  if (component === null) throw new Error(`${label} is empty`);
  if (!sameOwnKeys(value, component)) {
    throw new Error(`${label} carries an explicitly undefined field`);
  }
}

function prototypeRepairError(repair: PrototypeRepair, label: string): Error {
  const at =
    repair.index === undefined
      ? repair.field
      : `${repair.field}[${repair.index}]`;
  return new Error(`${label}.${at}: ${repair.message}`);
}

/** Whether `raw` has exactly the own keys of `canonical`, all the way down. */
function sameOwnKeys(raw: unknown, canonical: unknown): boolean {
  if (typeof canonical !== 'object' || canonical === null) return true;
  if (typeof raw !== 'object' || raw === null) return false;
  if (Array.isArray(canonical)) {
    return (
      Array.isArray(raw) &&
      raw.length === canonical.length &&
      canonical.every((item, index) => sameOwnKeys(raw[index], item))
    );
  }
  const rawKeys = Object.keys(raw);
  const keys = Object.keys(canonical);
  return (
    rawKeys.length === keys.length &&
    keys.every((key) =>
      sameOwnKeys(
        (raw as Record<string, unknown>)[key],
        (canonical as Record<string, unknown>)[key],
      ),
    )
  );
}

function validateComponentPayload(
  key: Exclude<keyof NativeSceneNodeComponentsSnapshot, 'text'>,
  value: Record<string, unknown>,
  label: string,
): void {
  const requiredNumbers = (keys: readonly string[]): void => {
    assertRequiredKeys(value, keys, label);
    keys.forEach((field) => assertNumber(value[field], `${label}.${field}`));
  };
  switch (key) {
    case 'transform':
      requiredNumbers(['x', 'y', 'width', 'height', 'rotation']);
      if (value.skew !== undefined) {
        assertNumber(value.skew, `${label}.skew`);
        if (!isPersistableSkew(value.skew)) {
          throw new Error(
            `${label}.skew must be strictly between -${MAX_ABS_SKEW_DEG} and ${MAX_ABS_SKEW_DEG} degrees, clear of the singular boundary`,
          );
        }
      }
      if (value.flipHorizontal !== undefined)
        assertBoolean(value.flipHorizontal, `${label}.flipHorizontal`);
      return;
    case 'appearance':
      assertRequiredKeys(
        value,
        ['opacity', 'visible', 'locked', 'blendMode'],
        label,
      );
      assertNumber(value.opacity, `${label}.opacity`);
      assertBoolean(value.visible, `${label}.visible`);
      assertBoolean(value.locked, `${label}.locked`);
      assertEnum(value.blendMode, BLEND_MODES, `${label}.blendMode`);
      return;
    case 'fills':
    case 'strokes':
    case 'effects': {
      const field = key;
      assertArray(value[field], `${label}.${field}`);
      if (
        value[field].length > NATIVE_SCENE_SNAPSHOT_LIMITS.maxComponentItems
      ) {
        throw new Error(`${label}.${field} has too many items`);
      }
      value[field].forEach((item, index) => {
        if (key === 'fills') validateFill(item, `${label}.${field}[${index}]`);
        else if (key === 'strokes')
          validateStroke(item, `${label}.${field}[${index}]`);
        else validateEffect(item, `${label}.${field}[${index}]`);
      });
      return;
    }
    case 'cornerRadius':
      validateCornerRadius(value.cornerRadius, `${label}.cornerRadius`);
      return;
    case 'cornerSmoothing':
      assertNumber(value.cornerSmoothing, `${label}.cornerSmoothing`);
      return;
    case 'radialShape':
      assertRequiredKeys(value, ['pointCount'], label);
      assertNumber(value.pointCount, `${label}.pointCount`);
      if (!isValidRadialPointCount(value.pointCount)) {
        throw new Error(
          `${label}.pointCount must be a safe integer in the range [${RADIAL_MIN_POINT_COUNT}, ${RADIAL_MAX_POINT_COUNT}]`,
        );
      }
      if (value.innerRatio !== undefined) {
        assertNumber(value.innerRatio, `${label}.innerRatio`);
        if (!isPersistableInnerRatio(value.innerRatio)) {
          throw new Error(
            `${label}.innerRatio must be in the range [${RADIAL_MIN_INNER_RATIO}, ${RADIAL_MAX_INNER_RATIO}]`,
          );
        }
      }
      return;
    case 'children': {
      if (value.clipContent !== undefined)
        assertBoolean(value.clipContent, `${label}.clipContent`);
      if (value.flexLayout !== undefined && value.flexLayout !== null) {
        const flexLabel = `${label}.flexLayout`;
        assertPlainObject(value.flexLayout, flexLabel);
        assertExactKeys(
          value.flexLayout,
          new Set([
            ...FLEX_LAYOUT_CONTRACT.keys.layout,
            ...FLEX_LAYOUT_CONTRACT.keys.optionalLayout,
          ]),
          flexLabel,
        );
        assertRequiredKeys(
          value.flexLayout,
          FLEX_LAYOUT_CONTRACT.keys.layout,
          flexLabel,
        );
        if (value.flexLayout.wrapTrackSizing !== undefined)
          assertEnum(
            value.flexLayout.wrapTrackSizing,
            FLEX_LAYOUT_CONTRACT.wrapTrackSizing,
            `${flexLabel}.wrapTrackSizing`,
          );
        assertEnum(
          value.flexLayout.mode,
          FLEX_LAYOUT_CONTRACT.modes,
          `${flexLabel}.mode`,
        );
        assertEnum(
          value.flexLayout.direction,
          FLEX_LAYOUT_CONTRACT.directions,
          `${flexLabel}.direction`,
        );
        assertPlainObject(value.flexLayout.sizing, `${flexLabel}.sizing`);
        assertExactKeys(
          value.flexLayout.sizing,
          new Set(FLEX_LAYOUT_CONTRACT.keys.axes),
          `${flexLabel}.sizing`,
        );
        assertRequiredKeys(
          value.flexLayout.sizing,
          FLEX_LAYOUT_CONTRACT.keys.axes,
          `${flexLabel}.sizing`,
        );
        assertEnum(
          value.flexLayout.sizing.horizontal,
          FLEX_LAYOUT_CONTRACT.containerSizing,
          `${flexLabel}.sizing.horizontal`,
        );
        assertEnum(
          value.flexLayout.sizing.vertical,
          FLEX_LAYOUT_CONTRACT.containerSizing,
          `${flexLabel}.sizing.vertical`,
        );
        assertPlainObject(value.flexLayout.alignment, `${flexLabel}.alignment`);
        assertExactKeys(
          value.flexLayout.alignment,
          new Set(FLEX_LAYOUT_CONTRACT.keys.axes),
          `${flexLabel}.alignment`,
        );
        assertRequiredKeys(
          value.flexLayout.alignment,
          FLEX_LAYOUT_CONTRACT.keys.axes,
          `${flexLabel}.alignment`,
        );
        assertEnum(
          value.flexLayout.alignment.horizontal,
          FLEX_LAYOUT_CONTRACT.alignments,
          `${flexLabel}.alignment.horizontal`,
        );
        assertEnum(
          value.flexLayout.alignment.vertical,
          FLEX_LAYOUT_CONTRACT.alignments,
          `${flexLabel}.alignment.vertical`,
        );
        if (
          value.flexLayout.alignment.horizontal === 'baseline' ||
          (value.flexLayout.alignment.vertical === 'baseline' &&
            value.flexLayout.direction !== 'horizontal')
        ) {
          throw new Error(
            `${flexLabel}.baseline requires a horizontal layout and vertical alignment`,
          );
        }
        assertPlainObject(
          value.flexLayout.distribution,
          `${flexLabel}.distribution`,
        );
        assertExactKeys(
          value.flexLayout.distribution,
          new Set(FLEX_LAYOUT_CONTRACT.keys.distribution),
          `${flexLabel}.distribution`,
        );
        assertRequiredKeys(
          value.flexLayout.distribution,
          FLEX_LAYOUT_CONTRACT.keys.distribution,
          `${flexLabel}.distribution`,
        );
        assertEnum(
          value.flexLayout.distribution.mode,
          FLEX_LAYOUT_CONTRACT.distributions,
          `${flexLabel}.distribution.mode`,
        );
        assertNumber(
          value.flexLayout.distribution.gap,
          `${flexLabel}.distribution.gap`,
        );
        assertPlainObject(value.flexLayout.padding, `${flexLabel}.padding`);
        assertExactKeys(
          value.flexLayout.padding,
          new Set(FLEX_LAYOUT_CONTRACT.keys.padding),
          `${flexLabel}.padding`,
        );
        assertRequiredKeys(
          value.flexLayout.padding,
          FLEX_LAYOUT_CONTRACT.keys.padding,
          `${flexLabel}.padding`,
        );
        for (const field of FLEX_LAYOUT_CONTRACT.keys.padding) {
          assertNumber(
            value.flexLayout.padding[field],
            `${flexLabel}.padding.${field}`,
          );
        }
        assertBoolean(
          value.flexLayout.strokesIncludedInLayout,
          `${flexLabel}.strokesIncludedInLayout`,
        );
        assertBoolean(value.flexLayout.wrap, `${flexLabel}.wrap`);
        if (
          value.flexLayout.wrap === true &&
          value.flexLayout.direction !== 'horizontal'
        ) {
          throw new Error(`${flexLabel}.wrap requires horizontal direction`);
        }
        assertPlainObject(
          value.flexLayout.counterAxis,
          `${flexLabel}.counterAxis`,
        );
        assertExactKeys(
          value.flexLayout.counterAxis,
          new Set(FLEX_LAYOUT_CONTRACT.keys.counterAxis),
          `${flexLabel}.counterAxis`,
        );
        assertRequiredKeys(
          value.flexLayout.counterAxis,
          ['mode'],
          `${flexLabel}.counterAxis`,
        );
        assertEnum(
          value.flexLayout.counterAxis.mode,
          FLEX_LAYOUT_CONTRACT.counterAxisModes,
          `${flexLabel}.counterAxis.mode`,
        );
        if (value.flexLayout.counterAxis.gap !== undefined) {
          assertNumber(
            value.flexLayout.counterAxis.gap,
            `${flexLabel}.counterAxis.gap`,
          );
        }
        assertEnum(
          value.flexLayout.stacking,
          FLEX_LAYOUT_CONTRACT.stacking,
          `${flexLabel}.stacking`,
        );
      }
      return;
    }
    case 'layoutChild': {
      if (value.wrapBasis !== undefined) {
        assertNumber(value.wrapBasis, `${label}.wrapBasis`);
        if (value.wrapBasis < 0)
          throw new Error(
            `${label}.wrapBasis is outside the non-negative range`,
          );
      }
      assertRequiredKeys(value, ['sizing', 'participation', 'bounds'], label);
      assertPlainObject(value.sizing, `${label}.sizing`);
      assertExactKeys(
        value.sizing,
        new Set(FLEX_LAYOUT_CONTRACT.keys.axes),
        `${label}.sizing`,
      );
      assertRequiredKeys(
        value.sizing,
        FLEX_LAYOUT_CONTRACT.keys.axes,
        `${label}.sizing`,
      );
      for (const axis of FLEX_LAYOUT_CONTRACT.keys.axes) {
        assertEnum(
          value.sizing[axis],
          FLEX_LAYOUT_CONTRACT.itemSizing,
          `${label}.sizing.${axis}`,
        );
      }
      assertEnum(
        value.participation,
        ['flow', 'absolute'],
        `${label}.participation`,
      );
      assertPlainObject(value.bounds, `${label}.bounds`);
      assertExactKeys(
        value.bounds,
        new Set(FLEX_LAYOUT_CONTRACT.keys.axes),
        `${label}.bounds`,
      );
      assertRequiredKeys(
        value.bounds,
        FLEX_LAYOUT_CONTRACT.keys.axes,
        `${label}.bounds`,
      );
      for (const axis of FLEX_LAYOUT_CONTRACT.keys.axes) {
        const bounds = value.bounds[axis];
        assertPlainObject(bounds, `${label}.bounds.${axis}`);
        assertExactKeys(
          bounds,
          new Set(['min', 'max']),
          `${label}.bounds.${axis}`,
        );
        if (bounds.min !== undefined) {
          assertNumber(bounds.min, `${label}.bounds.${axis}.min`);
          if (bounds.min < 0)
            throw new Error(
              `${label}.bounds.${axis}.min is outside the non-negative range`,
            );
        }
        if (bounds.max !== undefined) {
          assertNumber(bounds.max, `${label}.bounds.${axis}.max`);
          if (bounds.max < 0)
            throw new Error(
              `${label}.bounds.${axis}.max is outside the non-negative range`,
            );
        }
        if (
          typeof bounds.min === 'number' &&
          typeof bounds.max === 'number' &&
          bounds.min > bounds.max
        ) {
          throw new Error(
            `${label}.bounds.${axis} has an invalid range: min must not exceed max`,
          );
        }
      }
      return;
    }
    case 'constraints':
      assertEnum(
        value.horizontal,
        ['min', 'max', 'center', 'stretch', 'scale'],
        `${label}.horizontal`,
      );
      assertEnum(
        value.vertical,
        ['min', 'max', 'center', 'stretch', 'scale'],
        `${label}.vertical`,
      );
      return;
    case 'layoutGrids':
      assertArray(value.grids, `${label}.grids`);
      if (value.grids.length > NATIVE_SCENE_SNAPSHOT_LIMITS.maxComponentItems)
        throw new Error(`${label}.grids has too many items`);
      value.grids.forEach((grid, index) => {
        const gridLabel = `${label}.grids[${index}]`;
        assertPlainObject(grid, gridLabel);
        assertExactKeys(
          grid,
          new Set([
            'pattern',
            'visible',
            'color',
            'count',
            'size',
            'gutter',
            'margin',
            'alignment',
          ]),
          gridLabel,
        );
        assertEnum(
          grid.pattern,
          ['columns', 'rows', 'grid'],
          `${gridLabel}.pattern`,
        );
        assertBoolean(grid.visible, `${gridLabel}.visible`);
        validateRgba(grid.color, `${gridLabel}.color`);
        for (const field of ['count', 'size', 'gutter', 'margin'])
          assertNumber(grid[field], `${gridLabel}.${field}`);
        assertEnum(
          grid.alignment,
          ['min', 'max', 'center', 'stretch'],
          `${gridLabel}.alignment`,
        );
      });
      return;
    case 'points':
      assertArray(value.points, `${label}.points`);
      if (value.points.length > NATIVE_SCENE_SNAPSHOT_LIMITS.maxPathVertices)
        throw new Error(`${label}.points has too many items`);
      value.points.forEach((point, index) =>
        validateNumberTuple(point, 2, `${label}.points[${index}]`),
      );
      return;
    case 'endpoints':
      assertEnum(value.start, ENDPOINT_STYLES, `${label}.start`);
      assertEnum(value.end, ENDPOINT_STYLES, `${label}.end`);
      return;
    case 'image':
      assertNonEmptyString(value.src, `${label}.src`);
      assertEnum(
        value.fit,
        ['fill', 'contain', 'cover', 'crop', 'tile'],
        `${label}.fit`,
      );
      validateImageRasterOptions(value, label);
      return;
    case 'path':
      assertEnum(value.fillRule, ['nonzero', 'evenodd'], `${label}.fillRule`);
      validatePathSubPaths(value.subPaths, `${label}.subPaths`);
      return;
    case 'exportSettings':
      assertArray(value.settings, `${label}.settings`);
      if (
        value.settings.length > NATIVE_SCENE_SNAPSHOT_LIMITS.maxComponentItems
      )
        throw new Error(`${label}.settings has too many items`);
      value.settings.forEach((setting, index) => {
        const settingLabel = `${label}.settings[${index}]`;
        assertPlainObject(setting, settingLabel);
        assertExactKeys(
          setting,
          new Set(['format', 'scale', 'suffix', 'contentsOnly', 'limits']),
          settingLabel,
        );
        assertEnum(
          setting.format,
          ['png', 'jpg', 'svg', 'pdf'],
          `${settingLabel}.format`,
        );
        assertNumber(setting.scale, `${settingLabel}.scale`);
        assertString(setting.suffix, `${settingLabel}.suffix`);
        if (setting.contentsOnly !== undefined)
          assertBoolean(setting.contentsOnly, `${settingLabel}.contentsOnly`);
        // `ExportResourceLimits`: per-instruction resource ceilings. Every
        // field is optional; an absent `limits` means the exporter's default
        // policy applies, so an empty object is a valid (if inert) override.
        if (setting.limits !== undefined) {
          const limitsLabel = `${settingLabel}.limits`;
          assertPlainObject(setting.limits, limitsLabel);
          assertExactKeys(
            setting.limits,
            new Set(EXPORT_RESOURCE_LIMIT_KEYS),
            limitsLabel,
          );
          for (const limit of EXPORT_RESOURCE_LIMIT_KEYS) {
            if (setting.limits[limit] !== undefined)
              assertNumber(setting.limits[limit], `${limitsLabel}.${limit}`);
          }
        }
      });
      return;
    case 'behavior':
      validateBehaviorPayload(value, label);
      return;
    case 'prototype':
      validatePrototypePayload(value, label);
      return;
    case 'componentSet': {
      assertNonEmptyString(value.defaultVariantId, `${label}.defaultVariantId`);
      assertArray(value.variantAxes, `${label}.variantAxes`);
      if (
        value.variantAxes.length >
        NATIVE_SCENE_SNAPSHOT_LIMITS.maxComponentItems
      )
        throw new Error(`${label}.variantAxes has too many items`);
      const axisIds = new Set<string>();
      value.variantAxes.forEach((axis, index) => {
        const axisLabel = `${label}.variantAxes[${index}]`;
        assertPlainObject(axis, axisLabel);
        assertExactKeys(
          axis,
          new Set(['id', 'name', 'values', 'defaultValue']),
          axisLabel,
        );
        assertNonEmptyString(axis.id, `${axisLabel}.id`);
        assertNonEmptyString(axis.name, `${axisLabel}.name`);
        if (axisIds.has(axis.id))
          throw new Error(`${label}.variantAxes has duplicate id "${axis.id}"`);
        axisIds.add(axis.id);
        assertArray(axis.values, `${axisLabel}.values`);
        const values = new Set<string>();
        axis.values.forEach((option, optionIndex) => {
          assertNonEmptyString(option, `${axisLabel}.values[${optionIndex}]`);
          if (values.has(option))
            throw new Error(
              `${axisLabel}.values has duplicate value "${option}"`,
            );
          values.add(option);
        });
        assertNonEmptyString(axis.defaultValue, `${axisLabel}.defaultValue`);
        if (!values.has(axis.defaultValue))
          throw new Error(`${axisLabel}.defaultValue must be one of values`);
      });
      return;
    }
    case 'componentVariant':
      assertPlainObject(value.coordinates, `${label}.coordinates`);
      for (const [axisId, coordinate] of Object.entries(value.coordinates)) {
        assertNonEmptyString(axisId, `${label}.coordinates key`);
        assertNonEmptyString(coordinate, `${label}.coordinates.${axisId}`);
      }
      return;
    case 'componentLayer':
      assertNonEmptyString(value.id, `${label}.id`);
      return;
    case 'instance':
      assertNonEmptyString(value.componentSetId, `${label}.componentSetId`);
      assertNonEmptyString(value.variantId, `${label}.variantId`);
      if (value.interactiveVariants !== undefined)
        assertBoolean(
          value.interactiveVariants,
          `${label}.interactiveVariants`,
        );
      return;
    case 'instanceOverrides':
      assertArray(value.properties, `${label}.properties`);
      if (
        value.properties.length > NATIVE_SCENE_SNAPSHOT_LIMITS.maxComponentItems
      )
        throw new Error(`${label}.properties has too many items`);
      value.properties.forEach((override, index) =>
        validateInstanceOverride(override, `${label}.properties[${index}]`),
      );
      return;
    case 'componentPropertyDefs':
      return;
    case 'componentPropertyRefs':
      for (const field of ['visible', 'characters', 'mainComponent']) {
        if (value[field] !== undefined)
          assertNonEmptyString(value[field], `${label}.${field}`);
      }
      return;
    case 'componentProperties':
      assertPlainObject(value.values, `${label}.values`);
      for (const [id, propertyValue] of Object.entries(value.values)) {
        assertNonEmptyString(id, `${label}.values key`);
        if (
          typeof propertyValue !== 'string' &&
          typeof propertyValue !== 'boolean'
        )
          throw new Error(`${label}.values.${id} is invalid`);
      }
      return;
    case 'valueSources':
      assertPlainObject(value.sources, `${label}.sources`);
      for (const [target, source] of Object.entries(value.sources)) {
        const sourceLabel = `${label}.sources.${target}`;
        try {
          parseBindingTargetKey(target);
        } catch {
          throw new Error(`${sourceLabel} is not a canonical binding target`);
        }
        assertPlainObject(source, sourceLabel);
        assertExactKeys(
          source,
          new Set(['source', 'subField', 'modifier']),
          sourceLabel,
        );
        assertString(source.source, `${sourceLabel}.source`);
        if (source.subField !== undefined)
          assertNonEmptyString(source.subField, `${sourceLabel}.subField`);
        if (source.modifier !== undefined) {
          assertPlainObject(source.modifier, `${sourceLabel}.modifier`);
          assertExactKeys(
            source.modifier,
            new Set(['type', 'value', 'space', 'color']),
            `${sourceLabel}.modifier`,
          );
          assertEnum(
            source.modifier.type,
            ['lighten', 'darken', 'alpha', 'mix'],
            `${sourceLabel}.modifier.type`,
          );
          assertString(source.modifier.value, `${sourceLabel}.modifier.value`);
          assertEnum(
            source.modifier.space,
            ['srgb', 'hsl', 'lch', 'p3'],
            `${sourceLabel}.modifier.space`,
          );
          if (source.modifier.type === 'mix')
            assertString(
              source.modifier.color,
              `${sourceLabel}.modifier.color`,
            );
          else if (source.modifier.color !== undefined)
            throw new Error(
              `${sourceLabel}.modifier.color is only valid for mix`,
            );
        }
      }
      return;
    case 'themeOverrides':
      assertPlainObject(value.overrides, `${label}.overrides`);
      for (const [themeGroupId, themeId] of Object.entries(value.overrides)) {
        assertNonEmptyString(themeGroupId, `${label}.overrides key`);
        assertNonEmptyString(themeId, `${label}.overrides.${themeGroupId}`);
      }
      return;
  }
}

export function validateComponents(
  value: unknown,
  label: string,
): asserts value is NativeSceneNodeComponentsSnapshot {
  assertPlainObject(value, label);
  assertExactKeys(value, COMPONENT_KEYS, label);
  if (!('transform' in value) || !('appearance' in value)) {
    throw new Error(`${label} requires transform and appearance`);
  }
  assertPlainObject(value.transform, `${label}.transform`);
  assertPlainObject(value.appearance, `${label}.appearance`);
  for (const [key, component] of Object.entries(value)) {
    if (key === 'text') continue;
    assertPlainObject(component, `${label}.${key}`);
    assertExactKeys(
      component,
      COMPONENT_FIELD_KEYS[
        key as Exclude<keyof NativeSceneNodeComponentsSnapshot, 'text'>
      ],
      `${label}.${key}`,
    );
    validateComponentPayload(
      key as Exclude<keyof NativeSceneNodeComponentsSnapshot, 'text'>,
      component,
      `${label}.${key}`,
    );
  }
  for (const key of ['x', 'y', 'width', 'height', 'rotation'] as const) {
    if (typeof value.transform[key] !== 'number')
      throw new Error(`${label}.transform.${key} is required`);
  }
  if (
    typeof value.appearance.opacity !== 'number' ||
    typeof value.appearance.visible !== 'boolean' ||
    typeof value.appearance.locked !== 'boolean' ||
    typeof value.appearance.blendMode !== 'string'
  ) {
    throw new Error(`${label}.appearance is invalid`);
  }
  const componentSet = value.componentSet as
    Record<string, unknown> | undefined;
  const instance = value.instance as Record<string, unknown> | undefined;
  const image = value.image as Record<string, unknown> | undefined;
  const propertyDefs = value.componentPropertyDefs as
    Record<string, unknown> | undefined;
  if (componentSet !== undefined)
    assertNonEmptyString(
      componentSet.defaultVariantId,
      `${label}.componentSet.defaultVariantId`,
    );
  if (instance !== undefined) {
    assertNonEmptyString(
      instance.componentSetId,
      `${label}.instance.componentSetId`,
    );
    assertNonEmptyString(instance.variantId, `${label}.instance.variantId`);
  }
  if (image !== undefined)
    assertNonEmptyString(image.src, `${label}.image.src`);
  if (propertyDefs !== undefined && !Array.isArray(propertyDefs.definitions)) {
    throw new Error(
      `${label}.componentPropertyDefs.definitions must be an array`,
    );
  }
  if (Array.isArray(propertyDefs?.definitions)) {
    if (
      propertyDefs.definitions.length >
      NATIVE_SCENE_SNAPSHOT_LIMITS.maxComponentItems
    ) {
      throw new Error(
        `${label}.componentPropertyDefs.definitions has too many items`,
      );
    }
    propertyDefs.definitions.forEach((definition, index) => {
      const definitionLabel = `${label}.componentPropertyDefs.definitions[${index}]`;
      assertPlainObject(definition, definitionLabel);
      assertExactKeys(
        definition,
        new Set(['id', 'name', 'type', 'defaultValue', 'preferredValues']),
        definitionLabel,
      );
      assertNonEmptyString(definition.id, `${definitionLabel}.id`);
      assertNonEmptyString(definition.name, `${definitionLabel}.name`);
      if (
        !['boolean', 'text', 'instanceSwap'].includes(definition.type as string)
      ) {
        throw new Error(`${definitionLabel}.type is invalid`);
      }
      if (
        typeof definition.defaultValue !== 'string' &&
        typeof definition.defaultValue !== 'boolean'
      ) {
        throw new Error(`${definitionLabel}.defaultValue is invalid`);
      }
      if (
        (definition.type === 'boolean' &&
          typeof definition.defaultValue !== 'boolean') ||
        (definition.type !== 'boolean' &&
          typeof definition.defaultValue !== 'string')
      ) {
        throw new Error(
          `${definitionLabel}.defaultValue does not match its type`,
        );
      }
      if (
        definition.type !== 'instanceSwap' &&
        definition.preferredValues !== undefined
      ) {
        throw new Error(
          `${definitionLabel}.preferredValues is only valid for instanceSwap definitions`,
        );
      }
      for (const field of ['preferredValues']) {
        if (definition[field] === undefined) continue;
        assertArray(definition[field], `${definitionLabel}.${field}`);
        definition[field].forEach((option, optionIndex) =>
          assertNonEmptyString(
            option,
            `${definitionLabel}.${field}[${optionIndex}]`,
          ),
        );
      }
    });
  }
  if (value.text !== undefined) validateText(value.text, `${label}.text`);
}

export function referencedNodeIds(
  node: NativeSceneNodeSnapshot,
  lookup?: (id: string) => NativeSceneNodeSnapshot | undefined,
  definitionOwner?: (
    node: NativeSceneNodeSnapshot,
    definitionId: string,
  ) => NativeSceneNodeSnapshot | undefined,
): string[] {
  const refs: string[] = [];
  const { componentSet, instance, componentPropertyDefs } = node.components;
  if (componentSet) refs.push(componentSet.defaultVariantId);
  if (instance) refs.push(instance.componentSetId, instance.variantId);
  for (const definition of componentPropertyDefs?.definitions ?? []) {
    if (definition.type !== 'instanceSwap') continue;
    if (typeof definition.defaultValue === 'string')
      refs.push(definition.defaultValue);
    refs.push(...(definition.preferredValues ?? []));
  }
  for (const definitionId of Object.values(
    node.components.componentPropertyRefs ?? {},
  )) {
    const owner = definitionOwner?.(node, definitionId);
    if (owner && owner.id !== node.id) refs.push(owner.id);
  }
  if (lookup && instance && node.components.componentProperties) {
    const main = lookup(instance.componentSetId);
    const definitionOwner = main?.components.componentPropertyDefs
      ? main
      : main?.parentId
        ? lookup(main.parentId)
        : undefined;
    for (const definition of definitionOwner?.components.componentPropertyDefs
      ?.definitions ?? []) {
      if (definition.type !== 'instanceSwap') continue;
      const override =
        node.components.componentProperties.values[definition.id];
      const target = override ?? definition.defaultValue;
      if (typeof target === 'string') refs.push(target);
    }
  }
  return [...new Set(refs.filter((id) => id.length > 0))];
}

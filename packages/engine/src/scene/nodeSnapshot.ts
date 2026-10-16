import type {
  BaseNode,
  NodeComponents,
  SceneNodeSnapshot,
} from '../nodes/types';
import { FLEX_LAYOUT_CONTRACT } from '../layout/flex/types';
import { deepClone } from '../utils/clone';

const apply = Reflect.apply;
const publishedSnapshots = new WeakSet<object>();
const GEOMETRY_FIELDS = {
  transform: [
    'x',
    'y',
    'width',
    'height',
    'rotation',
    'skew',
    'flipHorizontal',
  ],
  appearance: ['opacity', 'visible', 'locked', 'blendMode'],
  children: ['clipContent', 'flexLayout'],
  layoutChild: ['sizing', 'participation', 'bounds'],
  constraints: ['horizontal', 'vertical'],
} as const;
const OPAQUE_COMPONENTS = [
  'fills',
  'strokes',
  'effects',
  'cornerRadius',
  'cornerSmoothing',
  'layoutGrids',
  'text',
  'points',
  'arrowheads',
  'image',
  'path',
  'radialShape',
  'exportSettings',
  'componentSet',
  'componentVariant',
  'componentLayer',
  'instance',
  'instanceOverrides',
  'componentPropertyDefs',
  'componentPropertyRefs',
  'componentProperties',
  'valueSources',
  'themeOverrides',
] as const satisfies readonly (keyof NodeComponents)[];
const LAYOUT_RECORD_FIELDS = {
  sizing: FLEX_LAYOUT_CONTRACT.keys.axes,
  alignment: FLEX_LAYOUT_CONTRACT.keys.axes,
  distribution: FLEX_LAYOUT_CONTRACT.keys.distribution,
  counterAxis: FLEX_LAYOUT_CONTRACT.keys.counterAxis,
  padding: FLEX_LAYOUT_CONTRACT.keys.padding,
} as const;

/** Known hidden fields remain readable without entering a later one-level
 * spread. Nested layout JSON uses enumerable fields to capture its full value. */
function copyGeometryFields(
  source: object,
  keys: readonly string[],
  hiddenEnumerable = true,
): Record<string, unknown> {
  const fields: Record<string, unknown> = { ...source };
  for (const key of keys) {
    if (!Object.hasOwn(fields, key) && key in source) {
      Object.defineProperty(fields, key, {
        value: Reflect.get(source, key),
        enumerable: hiddenEnumerable,
        configurable: true,
        writable: true,
      });
    }
  }
  return fields;
}

function isRecord(value: unknown): value is object {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function copyContainerLayout(source: object): object {
  const layout = copyGeometryFields(source, FLEX_LAYOUT_CONTRACT.keys.layout);
  for (const [key, fields] of Object.entries(LAYOUT_RECORD_FIELDS)) {
    const value = layout[key];
    if (isRecord(value)) layout[key] = copyGeometryFields(value, fields);
  }
  return layout;
}

/** structuredClone omits hidden outer fields. Detach those known values
 * separately while retaining their original spread membership. */
function snapshotLayoutComponent(
  fields: Record<string, unknown>,
  keys: readonly string[],
): object {
  const cloned = snapshotLayoutValue(fields);
  let snapshot: Record<string, unknown> | undefined;
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(fields, key);
    if (!descriptor || descriptor.enumerable) continue;
    snapshot ??= { ...cloned };
    Object.defineProperty(snapshot, key, {
      ...descriptor,
      value: snapshotLayoutValue(descriptor.value),
    });
  }
  return snapshot ? Object.freeze(snapshot) : cloned;
}

/** Keep typeof function for the existing one-level merge's replacement rule.
 * Geometry reads only use detached fields; the caller's callable is not invoked. */
function preserveGeometryKind(source: object, snapshot: object): object {
  return typeof source === 'function'
    ? Object.freeze(
        Object.defineProperties(
          () => undefined,
          Object.getOwnPropertyDescriptors(snapshot),
        ),
      )
    : snapshot;
}

function captureGeometryComponent(
  key: keyof typeof GEOMETRY_FIELDS,
  source: object,
): object {
  const fields = copyGeometryFields(source, GEOMETRY_FIELDS[key], false);
  if (key === 'children') {
    if (isRecord(fields.flexLayout))
      fields.flexLayout = copyContainerLayout(fields.flexLayout);
    return preserveGeometryKind(
      source,
      snapshotLayoutComponent(fields, GEOMETRY_FIELDS[key]),
    );
  }
  if (key === 'layoutChild') {
    if (isRecord(fields.sizing)) {
      fields.sizing = copyGeometryFields(
        fields.sizing,
        FLEX_LAYOUT_CONTRACT.keys.axes,
      );
    }
    if (isRecord(fields.bounds)) {
      const bounds = copyGeometryFields(
        fields.bounds,
        FLEX_LAYOUT_CONTRACT.keys.axes,
      );
      for (const axis of FLEX_LAYOUT_CONTRACT.keys.axes) {
        if (isRecord(bounds[axis]))
          bounds[axis] = copyGeometryFields(bounds[axis], ['min', 'max']);
      }
      fields.bounds = bounds;
    }
    return preserveGeometryKind(
      source,
      snapshotLayoutComponent(fields, GEOMETRY_FIELDS[key]),
    );
  }
  return preserveGeometryKind(source, Object.freeze(fields));
}

/** Capture owner-write geometry for a full bag or an enumerable patch. Known
 * opaque slots stay borrowed, including accessor timing and original receiver. */
export function captureSceneReadComponents<Value extends object>(
  source: Value,
  enumerableOnly = false,
): Value {
  const descriptors = Object.getOwnPropertyDescriptors(source);
  for (const key of Reflect.ownKeys(descriptors)) {
    const descriptor = Reflect.get(descriptors, key) as PropertyDescriptor;
    if (enumerableOnly && !descriptor.enumerable) {
      Reflect.deleteProperty(descriptors, key);
    } else if (!('value' in descriptor)) {
      const get = descriptor.get;
      descriptor.get = get ? () => apply(get, source, []) : undefined;
      descriptor.set = undefined;
    }
  }
  if (!enumerableOnly) {
    for (const key of OPAQUE_COMPONENTS) {
      if (!Object.hasOwn(descriptors, key) && key in source) {
        Object.defineProperty(descriptors, key, {
          value: {
            get: () => Reflect.get(source, key),
            configurable: true,
            enumerable: false,
          },
          configurable: true,
          enumerable: true,
          writable: true,
        });
      }
    }
  }
  for (const key of Object.keys(
    GEOMETRY_FIELDS,
  ) as (keyof typeof GEOMETRY_FIELDS)[]) {
    const descriptor = descriptors[key];
    if (enumerableOnly ? !descriptor?.enumerable : !(key in source)) continue;
    const current: unknown = Reflect.get(source, key);
    const value =
      isRecord(current) || typeof current === 'function'
        ? captureGeometryComponent(key, current)
        : current !== null && typeof current === 'object'
          ? snapshotLayoutValue(current)
          : current;
    Object.defineProperty(descriptors, key, {
      value: {
        value,
        enumerable: descriptor?.enumerable ?? false,
        configurable: true,
        writable: true,
      },
      configurable: true,
      enumerable: true,
      writable: true,
    });
  }
  // The descriptor API cannot infer the preserved component-slot shape.
  return Object.freeze(Object.defineProperties({}, descriptors)) as Value;
}

/** Layout cells are JSON in Yjs. Detach before protecting a published read:
 * freezing the raw cell would change the document's storage, not its reader. */
export function snapshotLayoutValue<T>(value: T): T {
  const snapshot = deepClone(value);
  const seen = new WeakSet<object>();
  const freeze = (part: unknown): void => {
    if (part === null || typeof part !== 'object' || seen.has(part)) return;
    seen.add(part);
    for (const child of Object.values(part)) freeze(child);
    Object.freeze(part);
  };
  freeze(snapshot);
  return snapshot;
}

/** Construction ownership only; does not retain snapshots or derived results. */
export function isPublishedNodeSnapshot(value: object): boolean {
  return publishedSnapshots.has(value);
}

/** The decoder owns these records. Paint and the live text document remain
 * opaque; only their component slots are protected against replacement.
 * Writes create a new snapshot through SceneGraph, including position-only
 * writes. Untouched components retain their identity for subscriptions. */
export function publishNodeSnapshot(node: BaseNode): SceneNodeSnapshot {
  Object.freeze(node.components.transform);
  Object.freeze(node.components.appearance);
  if (node.components.children) Object.freeze(node.components.children);
  if (node.components.constraints) Object.freeze(node.components.constraints);
  if (node.components.layoutChild) Object.freeze(node.components.layoutChild);
  Object.freeze(node.components);
  const snapshot = Object.freeze(node);
  publishedSnapshots.add(snapshot);
  return snapshot;
}

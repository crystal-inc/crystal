import type { AppearanceComponent, StrokeComponent } from './types';

// Construction provenance, not a visibility cache: every read checks live data.
// Weak ownership releases when the node/component is no longer reachable.
const appearances = new WeakSet<object>();

export function createNodeAppearance(
  init?: Partial<AppearanceComponent>,
): AppearanceComponent {
  const appearance: AppearanceComponent = {
    opacity: 1,
    visible: true,
    locked: false,
    blendMode: 'normal',
    ...init,
  };
  appearances.add(appearance);
  return appearance;
}

export function createDecodedAppearance(
  opacity: number,
  visible: boolean,
  locked: boolean,
  blendMode: AppearanceComponent['blendMode'],
): AppearanceComponent {
  const appearance = { opacity, visible, locked, blendMode };
  appearances.add(appearance);
  return appearance;
}

/** Unknown replacements and accessors decline without invoking user code. */
export function readOwnedAppearanceVisible(
  value: unknown,
): boolean | undefined {
  if (typeof value !== 'object' || value === null || !appearances.has(value))
    return undefined;
  const visible = Object.getOwnPropertyDescriptor(value, 'visible');
  return visible && 'value' in visible && typeof visible.value === 'boolean'
    ? visible.value
    : undefined;
}

// Empty stroke bags originate at the actual literal constructor, not at an
// overridable node-defaults factory. Public mutations are checked on every take.
const emptyStrokes = new WeakMap<object, StrokeComponent['strokes']>();
const decodedEmptyStrokes = new WeakSet<object>();
const canonicalArrayIterator = Array.prototype[Symbol.iterator];

export function createEmptyNodeStrokes(): StrokeComponent {
  const component = { strokes: [] };
  emptyStrokes.set(component, component.strokes);
  return component;
}

/** Published empty decoration owns a fresh literal list; it never borrows a
 * caller's paint bag or relies on a public freeze operation as provenance. */
export function createDecodedEmptyStrokes(): StrokeComponent {
  const strokes: StrokeComponent['strokes'] = [];
  Object.freeze(strokes);
  const component = Object.freeze({ strokes });
  decodedEmptyStrokes.add(component);
  return component;
}

export function isDecodedEmptyStrokes(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    decodedEmptyStrokes.has(value)
  );
}

export function snapshotOwnedEmptyStrokes(
  value: unknown,
): StrokeComponent | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const list = emptyStrokes.get(value);
  if (!list) return undefined;
  const property = Object.getOwnPropertyDescriptor(value, 'strokes');
  if (
    Object.getPrototypeOf(value) !== Object.prototype ||
    !property ||
    !('value' in property) ||
    property.value !== list ||
    Object.getPrototypeOf(list) !== Array.prototype ||
    Object.getOwnPropertyDescriptor(list, 'length')?.value !== 0 ||
    Object.getOwnPropertyDescriptor(list, Symbol.iterator) !== undefined ||
    Object.getOwnPropertyDescriptor(Array.prototype, Symbol.iterator)?.value !==
      canonicalArrayIterator
  )
    return undefined;
  return { strokes: [] };
}

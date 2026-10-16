import type { BaseNode, NodeType, TransformComponent } from '../nodes/types';
import { readOwnedAppearanceVisible } from '../nodes/ownedLayoutInputs';
import { NODE_TYPE_DEFINITIONS } from '../nodes/typeConfig/nodeDefinitions';
import {
  AUTO_FITTING_COMPONENTS,
  COMPONENTS_WITHOUT_CHILD_CONSTRAINTS,
} from '../nodes/typeConfig/componentRegistry';
import { FLEX_LAYOUT_CONTRACT, MAX_FLEX_MAGNITUDE } from '../layout/flex/types';
import type { SceneGraphLike } from '../scene/SceneGraphLike';

export interface PreparedFixedRootFlexCommit {
  readonly graph: SceneGraphLike;
  readonly rootId: string;
  readonly version: number;
}

export interface PreparedFixedRootFlexSnapshot {
  readonly container: BaseNode;
  readonly children: readonly BaseNode[];
  /** Native materialize completes this one-use capability after publication. */
  readonly completeCommit?: () => PreparedFixedRootFlexCommit | undefined;
}

// Finite construction identities, not computed layout answers. Replacements
// and accessors cannot acquire fixed-leaf semantics through a familiar type.
const typeDefinitions = new Map(
  Object.entries(NODE_TYPE_DEFINITIONS).map(([type, definition]) => [
    type,
    {
      definition,
      parenting: definition.parenting,
      autoLayout: definition.autoLayout,
      geometry: definition.geometry,
      transformWritePrecision: definition.geometry.transformWritePrecision,
    },
  ]),
);

const canonicalAutoFittingComponents = [...AUTO_FITTING_COMPONENTS];
const arrayIterator = Array.prototype[Symbol.iterator];
const ownKeys = Reflect.ownKeys;
const ownDescriptor = Object.getOwnPropertyDescriptor;
const prototypeOf = Object.getPrototypeOf;
const string = String;
const sameValue = Object.is;
const canonicalGlobals = [
  'Object',
  'Number',
  'Math',
  'Reflect',
  'Array',
  'Map',
  'Set',
  'WeakMap',
  'WeakSet',
].map((key) => [key, ownDescriptor(globalThis, key)!] as const);
const canonicalRecords = [
  Object.prototype,
  Array.prototype,
  Map.prototype,
  Set.prototype,
  WeakMap.prototype,
  WeakSet.prototype,
  Object,
  Number,
  Math,
  Reflect,
  Map,
  Set,
  Array,
  WeakMap,
  WeakSet,
  NODE_TYPE_DEFINITIONS,
  AUTO_FITTING_COMPONENTS,
  COMPONENTS_WITHOUT_CHILD_CONSTRAINTS,
  FLEX_LAYOUT_CONTRACT,
  FLEX_LAYOUT_CONTRACT.keys,
  FLEX_LAYOUT_CONTRACT.modes,
  FLEX_LAYOUT_CONTRACT.directions,
  FLEX_LAYOUT_CONTRACT.containerSizing,
  FLEX_LAYOUT_CONTRACT.itemSizing,
  FLEX_LAYOUT_CONTRACT.alignments,
  FLEX_LAYOUT_CONTRACT.distributions,
  FLEX_LAYOUT_CONTRACT.counterAxisModes,
  FLEX_LAYOUT_CONTRACT.stacking,
  FLEX_LAYOUT_CONTRACT.participation,
  FLEX_LAYOUT_CONTRACT.keys.layout,
  FLEX_LAYOUT_CONTRACT.keys.axes,
  FLEX_LAYOUT_CONTRACT.keys.distribution,
  FLEX_LAYOUT_CONTRACT.keys.counterAxis,
  FLEX_LAYOUT_CONTRACT.keys.padding,
  ...[...typeDefinitions.values()].flatMap((original) => [
    original.definition,
    original.parenting,
    original.autoLayout,
    original.geometry,
  ]),
].map((record) => ({
  record,
  prototype: prototypeOf(record),
  fields: ownKeys(record).map(
    (key) => [key, ownDescriptor(record, key)!] as const,
  ),
}));

/** Finite construction/environment identities, checked without invoking getters.
 * Frozen records still inherit absent geometry fields from their prototypes. */
export function hasCanonicalPreparedFixedRootFlexEnvironment(): boolean {
  // Indexed loops deliberately precede the Array.prototype identity check.
  for (let i = 0; i < canonicalRecords.length; i++) {
    const { record, prototype, fields } = canonicalRecords[i]!;
    if (
      prototypeOf(record) !== prototype ||
      ownKeys(record).length !== fields.length
    )
      return false;
    for (let j = 0; j < fields.length; j++) {
      const field = fields[j]!;
      const original = field[1];
      const current = ownDescriptor(record, field[0]);
      if (
        current === undefined ||
        !sameValue(current.value, original.value) ||
        current.get !== original.get ||
        current.set !== original.set ||
        current.enumerable !== original.enumerable
      )
        return false;
    }
  }
  for (let i = 0; i < canonicalGlobals.length; i++) {
    const row = canonicalGlobals[i]!;
    const current = ownDescriptor(globalThis, row[0]);
    const original = row[1];
    if (
      !current ||
      !sameValue(current.value, original.value) ||
      current.get !== original.get ||
      current.set !== original.set
    )
      return false;
  }
  return hasCanonicalAutoFittingComponents();
}
const VISIBLE_APPEARANCE = Object.freeze({
  opacity: 1,
  visible: true,
  locked: false,
  blendMode: 'normal' as const,
});

function hasCanonicalAutoFittingComponents(): boolean {
  return (
    Object.getPrototypeOf(AUTO_FITTING_COMPONENTS) === Array.prototype &&
    Object.getOwnPropertyDescriptor(
      AUTO_FITTING_COMPONENTS,
      Symbol.iterator,
    ) === undefined &&
    Object.getOwnPropertyDescriptor(Array.prototype, Symbol.iterator)?.value ===
      arrayIterator &&
    dataValue(AUTO_FITTING_COMPONENTS, 'length') ===
      canonicalAutoFittingComponents.length &&
    canonicalAutoFittingComponents.every(
      (key, index) => dataValue(AUTO_FITTING_COMPONENTS, string(index)) === key,
    )
  );
}

function hasCanonicalRootFrame(): boolean {
  const original = typeDefinitions.get('frame')!;
  return (
    dataValue(NODE_TYPE_DEFINITIONS, 'frame') === original.definition &&
    dataValue(original.definition, 'parenting') === original.parenting &&
    dataValue(original.definition, 'autoLayout') === original.autoLayout &&
    dataValue(original.definition, 'geometry') === original.geometry &&
    dataValue(original.geometry, 'transformWritePrecision') ===
      original.transformWritePrecision &&
    dataValue(original.parenting, 'acceptsChildren') === true &&
    dataValue(original.parenting, 'constrainsChildren') === true &&
    dataValue(original.parenting, 'boxless') === false &&
    dataValue(original.parenting, 'autoFitsToChildren') === false &&
    dataValue(original.autoLayout, 'hosts') === true
  );
}

function dataValue(value: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && 'value' in descriptor ? descriptor.value : undefined;
}

function isPlainFactRecord(value: unknown): value is object {
  return (
    value !== null &&
    typeof value === 'object' &&
    prototypeOf(value) === Object.prototype
  );
}

/** Copy only the finite layout inputs from private/native data records.
 * Malformed known fields decline; opaque JSON extras are never inspected.
 * Solver canonicalization retains authority over vocabulary and numeric limits. */
export function readFixedRootFlexLayoutFacts(value: unknown) {
  if (!isPlainFactRecord(value)) return undefined;
  const sizing = dataValue(value, 'sizing');
  const alignment = dataValue(value, 'alignment');
  const distribution = dataValue(value, 'distribution');
  const counterAxis = dataValue(value, 'counterAxis');
  const padding = dataValue(value, 'padding');
  if (
    !isPlainFactRecord(sizing) ||
    !isPlainFactRecord(alignment) ||
    !isPlainFactRecord(distribution) ||
    !isPlainFactRecord(counterAxis) ||
    !isPlainFactRecord(padding)
  )
    return undefined;
  const mode = dataValue(value, 'mode');
  const direction = dataValue(value, 'direction');
  const horizontalSizing = dataValue(sizing, 'horizontal');
  const verticalSizing = dataValue(sizing, 'vertical');
  const horizontalAlignment = dataValue(alignment, 'horizontal');
  const verticalAlignment = dataValue(alignment, 'vertical');
  const distributionMode = dataValue(distribution, 'mode');
  const distributionGap = dataValue(distribution, 'gap');
  const counterAxisMode = dataValue(counterAxis, 'mode');
  const counterGap = ownDescriptor(counterAxis, 'gap');
  if (counterGap && !('value' in counterGap)) return undefined;
  const counterAxisGap: unknown = counterGap?.value;
  const top = dataValue(padding, 'top');
  const right = dataValue(padding, 'right');
  const bottom = dataValue(padding, 'bottom');
  const left = dataValue(padding, 'left');
  const wrap = dataValue(value, 'wrap');
  const stacking = dataValue(value, 'stacking');
  const strokesIncludedInLayout = dataValue(value, 'strokesIncludedInLayout');
  if (
    typeof mode !== 'string' ||
    typeof direction !== 'string' ||
    typeof horizontalSizing !== 'string' ||
    typeof verticalSizing !== 'string' ||
    typeof horizontalAlignment !== 'string' ||
    typeof verticalAlignment !== 'string' ||
    typeof distributionMode !== 'string' ||
    typeof distributionGap !== 'number' ||
    typeof counterAxisMode !== 'string' ||
    (counterAxisGap !== undefined && typeof counterAxisGap !== 'number') ||
    typeof top !== 'number' ||
    typeof right !== 'number' ||
    typeof bottom !== 'number' ||
    typeof left !== 'number' ||
    typeof wrap !== 'boolean' ||
    typeof stacking !== 'string' ||
    typeof strokesIncludedInLayout !== 'boolean'
  )
    return undefined;
  return {
    mode,
    direction,
    sizing: { horizontal: horizontalSizing, vertical: verticalSizing },
    alignment: {
      horizontal: horizontalAlignment,
      vertical: verticalAlignment,
    },
    distribution: { mode: distributionMode, gap: distributionGap },
    counterAxis: { mode: counterAxisMode, gap: counterAxisGap },
    padding: { top, right, bottom, left },
    wrap,
    stacking,
    strokesIncludedInLayout,
  };
}

function fixedLeafTypes(): ReadonlySet<NodeType> {
  const result = new Set<NodeType>();
  for (const [type, original] of typeDefinitions) {
    if (
      dataValue(NODE_TYPE_DEFINITIONS, type) !== original.definition ||
      dataValue(original.definition, 'parenting') !== original.parenting ||
      dataValue(original.definition, 'autoLayout') !== original.autoLayout
    )
      continue;
    if (
      dataValue(original.parenting, 'acceptsChildren') === false &&
      dataValue(original.parenting, 'boxless') === false &&
      dataValue(original.parenting, 'autoFitsToChildren') === false &&
      dataValue(original.autoLayout, 'hosts') === false &&
      dataValue(original.autoLayout, 'participates') === true
    )
      result.add(type as NodeType);
  }
  return result;
}

/** Only module-owned, unexposed transforms are passed here. */
function isFiniteFixedGeometry(transform: TransformComponent): boolean {
  for (const key of ['x', 'y', 'width', 'height', 'rotation'] as const) {
    const value = transform[key];
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      Math.abs(value) > MAX_FLEX_MAGNITUDE
    )
      return false;
  }
  for (const key of ['skew', 'flipHorizontal'] as const) {
    if (!Object.hasOwn(transform, key) && key in transform) return false;
  }
  return (
    transform.width >= 0 &&
    transform.height >= 0 &&
    (transform.skew === undefined || transform.skew === 0) &&
    (transform.flipHorizontal === undefined ||
      typeof transform.flipHorizontal === 'boolean')
  );
}

/**
 * Called only by the native preparation's consumed private capability. Child
 * nodes/component bags/transforms have never escaped. Paint remains opaque;
 * borrowed appearance contributes only a freshly validated owned visible flag.
 */
export function snapshotPreparedFixedRootFlex(
  container: BaseNode,
  children: readonly BaseNode[],
): PreparedFixedRootFlexSnapshot | undefined {
  if (
    !hasCanonicalPreparedFixedRootFlexEnvironment() ||
    !hasCanonicalRootFrame() ||
    !hasCanonicalAutoFittingComponents() ||
    container.type !== 'frame' ||
    container.parentId !== null ||
    !children.length
  )
    return undefined;
  const components = container.components;
  if (
    Object.getPrototypeOf(components) !== Object.prototype ||
    [
      'text',
      'instance',
      'componentSet',
      'layoutChild',
      'instanceOverrides',
      'componentLayer',
      'componentVariant',
      'componentPropertyDefs',
      'componentProperties',
      'componentPropertyRefs',
    ].some((key) => key in components) ||
    readOwnedAppearanceVisible(components.appearance) !== true ||
    !isFiniteFixedGeometry(components.transform)
  )
    return undefined;
  const layout = readFixedRootFlexLayoutFacts(components.children?.flexLayout);
  if (
    !layout ||
    layout.sizing.horizontal !== 'hug' ||
    layout.sizing.vertical !== 'hug' ||
    layout.alignment.horizontal !== 'start' ||
    layout.alignment.vertical !== 'start' ||
    layout.distribution.mode !== 'packed' ||
    layout.wrap !== false
  )
    return undefined;
  const leafTypes = fixedLeafTypes();
  const snapshots: BaseNode[] = [];
  for (const child of children) {
    const c = child.components;
    if (
      !leafTypes.has(child.type) ||
      child.parentId !== container.id ||
      Object.getPrototypeOf(c) !== Object.prototype ||
      [
        'children',
        'text',
        'instance',
        'componentSet',
        'layoutChild',
        'constraints',
        'instanceOverrides',
        'componentLayer',
        'componentVariant',
        'componentPropertyDefs',
        'componentProperties',
        'componentPropertyRefs',
      ].some((key) => key in c) ||
      readOwnedAppearanceVisible(c.appearance) !== true ||
      !isFiniteFixedGeometry(c.transform)
    )
      return undefined;
    // No derived cache: this one solve owns its plain geometry/visibility data.
    snapshots.push({
      ...child,
      components: {
        ...c,
        appearance: VISIBLE_APPEARANCE,
      },
    });
  }
  return { container, children: snapshots };
}

import { deepClone } from '../../utils/clone';
import { deepAssign, type DeepPartial } from '../../utils/merge';
import { hasComponent } from '../guards';
import { isFragmentEmpty } from '../text/predicates';
import type { NodeType } from '../types';
import { DEFAULT_NODE_TYPE_CONFIG } from './defaults';
import type {
  CreationSize,
  DirectCreationBehavior,
  NodeTypeConfig,
} from './types';

export function defineNodeType(
  overrides: DeepPartial<NodeTypeConfig> = {},
): NodeTypeConfig {
  const base = deepClone(DEFAULT_NODE_TYPE_CONFIG) as NodeTypeConfig;
  return deepAssign(base, overrides);
}

function viewportBoxCreation(
  maxSize: CreationSize = { width: 100, height: 100 },
): DirectCreationBehavior {
  return {
    kind: 'viewport-box',
    click: {
      maxSize,
      anchor: 'center',
    },
    drag: { geometry: 'bounds' },
  };
}

function linearSegmentCreation(): DirectCreationBehavior {
  return {
    kind: 'linear-segment',
    click: {
      size: { width: 100, height: 1 },
      direction: 'horizontal',
      anchor: 'center',
    },
    drag: { geometry: 'endpoints' },
  };
}

const textCreation: DirectCreationBehavior = {
  kind: 'text',
  click: {
    layout: 'content-driven',
    autoResize: 'auto-both',
  },
  drag: {
    geometry: 'bounds',
    autoResize: 'fixed',
  },
};

export const NODE_TYPE_CONFIG: Record<NodeType, NodeTypeConfig> = {
  frame: defineNodeType({
    accessibility: { role: 'group' },
    parenting: {
      acceptsChildren: true,
      unwrappable: true,
      hoverBehavior: 'body-when-empty',
    },
    geometry: { alwaysPixelSnaps: true },
    autoLayout: { hosts: true },
    creation: {
      behavior: viewportBoxCreation(),
      clearsFillsWhenUsedAsWrapper: true,
    },
    display: { hidesChildContainerLabels: true },
  }),
  // Box-less auto-fitting container. Only what DIFFERS from the defaults is
  // spelled out (deep-merged): `scalesDescendants: true` / `absorbsSiblingsOnPlace: false`
  // already equal the defaults, so — like `frame` — they're omitted.
  // `componentable` is the DEFAULT `true`: like a group in a mainstream design
  // tool, a group CAN become a component (createComponent converts a single group
  // to a frame-variant first). `selectsAsUnit: true` — a group is an atomic
  // selection unit you must ENTER to reach its children (see selectsAsUnit doc).
  // `hidesChildContainerLabels: true` — a frame/section inside a group skips its
  // container label, matching the frame-in-frame nesting convention.
  group: defineNodeType({
    accessibility: { role: 'group' },
    parenting: {
      acceptsChildren: true,
      unwrappable: true,
      removeWhenEmpty: true,
      constrainsChildren: false,
      boxless: true,
      autoFitsToChildren: true,
      selectsAsUnit: true,
    },
    geometry: { primitive: 'none' },
    display: { showsContainerLabel: false, hidesChildContainerLabels: true },
  }),
  rect: defineNodeType({ creation: { behavior: viewportBoxCreation() } }),
  ellipse: defineNodeType({
    geometry: { primitive: 'ellipse' },
    creation: { behavior: viewportBoxCreation() },
  }),
  // Parametric leaf shapes: componentable, auto-layout participants, and
  // non-containers by default. Their contour is derived from `radialShape`.
  polygon: defineNodeType({
    geometry: { primitive: 'radial' },
    creation: { behavior: viewportBoxCreation() },
  }),
  star: defineNodeType({
    geometry: { primitive: 'radial' },
    creation: { behavior: viewportBoxCreation() },
  }),
  text: defineNodeType({
    geometry: { primitive: 'none' },
    editing: { textEditable: true },
    selection: {
      hideHandles: (state) => state.isEditing,
    },
    creation: {
      behavior: textCreation,
    },
    cleanup: {
      validate: (node) =>
        hasComponent(node, 'text') && isFragmentEmpty(node.components.text.doc),
    },
  }),
  line: defineNodeType({
    geometry: {
      primitive: 'polyline',
      transformWritePrecision: 'exact',
    },
    creation: { behavior: linearSegmentCreation() },
  }),
  arrow: defineNodeType({
    geometry: {
      primitive: 'polyline',
      transformWritePrecision: 'exact',
    },
    creation: { behavior: linearSegmentCreation() },
  }),
  image: defineNodeType({
    creation: { behavior: { kind: 'asset-placement' } },
  }),
  path: defineNodeType({ geometry: { primitive: 'path' } }),
  slice: defineNodeType({
    hitTest: { outlineOnly: true },
    parenting: { rootOnly: true },
    geometry: { primitive: 'none' },
    autoLayout: { participates: false },
    creation: { behavior: viewportBoxCreation() },
  }),
  section: defineNodeType({
    accessibility: {
      role: 'group',
    },
    parenting: {
      acceptsChildren: true,
      allowedParentTypes: ['section'],
      scalesDescendants: false,
      absorbsSiblingsOnPlace: true,
      unwrappable: true,
      hoverBehavior: 'label-only',
    },
    geometry: {
      alwaysPixelSnaps: true,
    },
    componentSystem: {
      componentable: false,
    },
    creation: {
      behavior: viewportBoxCreation({ width: 500, height: 500 }),
    },
    display: {
      containerLabelFontSizePx: 12,
    },
  }),
};

/**
 * The authoritative runtime list of every {@link NodeType} — the exhaustive
 * keys of {@link NODE_TYPE_CONFIG}, which is a `Record<NodeType, …>` so the
 * compiler forces it to cover the whole union. Consumers that must ENUMERATE
 * node types at runtime read this instead of re-listing the union by hand — the
 * list can never drift from `NodeType`. Reading a type's BEHAVIOR still goes
 * through the accessors (`getParentingConfigByType`, …), never the raw config.
 */
export const NODE_TYPES = Object.keys(NODE_TYPE_CONFIG) as readonly NodeType[];

/// <reference types="@figma/plugin-typings" />
import {
  type CornerRadius,
  type NodeId,
  type NodeKind,
  type NodeSnapshot,
  type ReadableNodeKind,
  nodeId,
} from '../../ir/operation';
import { type Capabilities, type Capability } from '../../capabilities';
import type { Stroke } from '../../stroke';
import type { Constraints } from '../../constraints';
import type { LayoutGrid as NeutralLayoutGrid } from '../../layoutGrid';
import type { DegradeDetail } from '../../degrade';
import { Unavailable } from '../../errors';
import { supportFor } from '../../capabilities/descriptor';
import { figmaConverter } from '../../convert/figma';
import type { FigmaStroke, FigmaStrokeAlign } from '../../convert/figma';
import {
  neutralBlendModeToFigma,
  neutralConstraintToFigma,
  neutralLayoutGridsToFigma,
} from '../../convert/figma';
import { assertScalarValue } from '../scalarValue';
import type { HostAdapter } from '../HostAdapter';
import type { ImageFit, ImageNodePropertiesPatch } from '../../image';
import {
  cropToFigmaTransform,
  neutralAdjustmentsToFigma,
} from '../../convert/figma/image';
import type {
  FlexChildLayoutConfig,
  FlexChildSizing,
  FlexLayoutConfig,
} from '../../flexLayout';
import { hexToFigmaRGB } from '../../convert/figma/color';
import {
  validatePrivatePluginDataEntry,
  validateSharedPluginDataEntry,
} from '@crystal/plugin-runtime';
import { assertValidPluginData } from '../../pluginData';

/**
 * The narrow set of props the adapter writes on a scene node. The figma
 * `SceneNode` union is much wider (Slice / Section / Sticky have no `resize` /
 * `fills` / corner props), but every node this adapter *creates* — rect /
 * ellipse / frame / text / line — carries all of them, so the cast is sound at
 * runtime. Localized here so the mutation sites stay honestly typed.
 */
interface WritableNode {
  x: number;
  y: number;
  rotation: number;
  name: string;
  opacity: number;
  visible: boolean;
  locked: boolean;
  /** `MinimalBlendMixin.blendMode` — present on every scene node. */
  blendMode: BlendMode;
  readonly width: number;
  readonly height: number;
  resize(width: number, height: number): void;
  fills: Paint[];
  // Figma has NO per-stroke object: a node carries `strokes: Paint[]` plus ONE
  // node-level `strokeWeight` / `strokeAlign` / `dashPattern` / `strokeCap` shared
  // across every paint (see FigmaStroke + the multi-stroke guard below).
  strokes: Paint[];
  strokeWeight: number;
  strokeAlign: FigmaStrokeAlign;
  dashPattern: number[];
  strokeCap: StrokeCap;
  // `IndividualStrokesMixin` per-side weights — rect / frame-like nodes carry these
  // independent edge widths alongside the shared `strokeWeight` baseline.
  strokeTopWeight: number;
  strokeRightWeight: number;
  strokeBottomWeight: number;
  strokeLeftWeight: number;
  cornerRadius: number;
  topLeftRadius: number;
  topRightRadius: number;
  bottomRightRadius: number;
  bottomLeftRadius: number;
  // `BlendMixin.effects` — the native ambient figma `Effect[]` (drop/inner shadow +
  // layer/background blur), on every scene node the adapter creates.
  effects: Effect[];
  constraints: Constraints2D;
  layoutGrids: ReadonlyArray<LayoutGrid>;
  remove(): void;
}

interface WritableTextNode extends WritableNode {
  characters: string;
  fontName: FontName | typeof figma.mixed;
  getRangeAllFontNames(start: number, end: number): FontName[];
}

interface FigmaFlexContainer extends WritableNode {
  layoutMode: 'NONE' | 'HORIZONTAL' | 'VERTICAL';
  primaryAxisAlignItems:
    | 'MIN'
    | 'CENTER'
    | 'MAX'
    | 'SPACE_BETWEEN'
    | 'SPACE_AROUND'
    | 'SPACE_EVENLY';
  counterAxisAlignItems: 'MIN' | 'CENTER' | 'MAX' | 'BASELINE';
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
  itemSpacing: number;
  itemReverseZIndex: boolean;
  strokesIncludedInLayout: boolean;
  layoutWrap: 'NO_WRAP' | 'WRAP';
  counterAxisSpacing: number | null;
  counterAxisAlignContent: 'AUTO' | 'SPACE_BETWEEN';
  layoutSizingHorizontal: 'FIXED' | 'HUG' | 'FILL';
  layoutSizingVertical: 'FIXED' | 'HUG' | 'FILL';
}

interface FigmaFlexChild extends WritableNode {
  layoutSizingHorizontal: 'FIXED' | 'HUG' | 'FILL';
  layoutSizingVertical: 'FIXED' | 'HUG' | 'FILL';
  layoutPositioning: 'AUTO' | 'ABSOLUTE';
  minWidth: number | null;
  maxWidth: number | null;
  minHeight: number | null;
  maxHeight: number | null;
}

/** The figma `Constraints` shape the adapter writes (its own 5-value enum per axis). */
interface Constraints2D {
  horizontal: 'MIN' | 'CENTER' | 'MAX' | 'STRETCH' | 'SCALE';
  vertical: 'MIN' | 'CENTER' | 'MAX' | 'STRETCH' | 'SCALE';
}

/**
 * Narrow a `SceneNode` to the writable surface the adapter uses. The wide
 * `SceneNode` union has members (Slice / Section / Sticky) that lack `resize` /
 * `fills` / corner props, so a plain `as WritableNode` won't compile — but every
 * node this adapter CREATES (rect / ellipse / frame / text / line) carries them.
 * We cast to the INTERSECTION `SceneNode & WritableNode`: it's a subtype of
 * `SceneNode`, so this is a single narrowing `as` (NOT a `as unknown as`
 * type-laundering) — the created node structurally satisfies it at runtime.
 */
const writable = (node: SceneNode): WritableNode =>
  node as SceneNode & WritableNode;

interface ImmediateCheckpoint {
  width: number;
  height: number;
  values: Map<string, unknown>;
  componentValues?: Record<string, string | boolean>;
  parent: (BaseNode & ChildrenMixin) | null;
  index: number;
  descendants: Array<{ handle: SceneNode; checkpoint: ImmediateCheckpoint }>;
}

const FIGMA_MUTABLE_KEYS = [
  'x',
  'y',
  'rotation',
  'name',
  'opacity',
  'visible',
  'locked',
  'blendMode',
  'fills',
  'strokes',
  'strokeWeight',
  'strokeAlign',
  'dashPattern',
  'strokeCap',
  'strokeTopWeight',
  'strokeRightWeight',
  'strokeBottomWeight',
  'strokeLeftWeight',
  'cornerRadius',
  'topLeftRadius',
  'topRightRadius',
  'bottomRightRadius',
  'bottomLeftRadius',
  'effects',
  'constraints',
  'layoutGrids',
  'clipsContent',
  'characters',
  'layoutMode',
  'primaryAxisAlignItems',
  'counterAxisAlignItems',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'itemSpacing',
  'itemReverseZIndex',
  'strokesIncludedInLayout',
  'layoutWrap',
  'counterAxisSpacing',
  'counterAxisAlignContent',
  'layoutSizingHorizontal',
  'layoutSizingVertical',
  'layoutPositioning',
  'layoutGrow',
  'layoutAlign',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
] as const;

const checkpointFigmaNode = (handle: SceneNode): ImmediateCheckpoint => {
  const values = new Map<string, unknown>();
  const record = handle as SceneNode & Record<string, unknown>;
  for (const key of FIGMA_MUTABLE_KEYS) {
    if (key in record) {
      const value = record[key];
      values.set(
        key,
        Array.isArray(value)
          ? [...value]
          : value && typeof value === 'object'
            ? { ...value }
            : value,
      );
    }
  }
  const node = writable(handle);
  const componentValues =
    'setProperties' in handle && 'componentProperties' in handle
      ? Object.fromEntries(
          Object.entries(handle.componentProperties).map(([key, property]) => [
            key,
            property.value,
          ]),
        )
      : undefined;
  const parent =
    handle.parent && 'children' in handle.parent ? handle.parent : null;
  const index = parent ? parent.children.indexOf(handle) : -1;
  const descendants =
    'children' in handle
      ? handle.children.map((child) => ({
          handle: child,
          checkpoint: checkpointFigmaNode(child),
        }))
      : [];
  return {
    width: node.width,
    height: node.height,
    values,
    parent,
    index,
    descendants,
    ...(componentValues ? { componentValues } : {}),
  };
};

const FIGMA_AUTO_LAYOUT_CONTAINER_KEYS = new Set<string>([
  'layoutMode',
  'primaryAxisAlignItems',
  'counterAxisAlignItems',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'itemSpacing',
  'itemReverseZIndex',
  'strokesIncludedInLayout',
  'layoutWrap',
  'counterAxisSpacing',
  'counterAxisAlignContent',
  'layoutSizingHorizontal',
  'layoutSizingVertical',
]);

const FIGMA_COMMON_AUTO_LAYOUT_KEYS = [
  'primaryAxisAlignItems',
  'counterAxisAlignItems',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'itemSpacing',
  'itemReverseZIndex',
  'strokesIncludedInLayout',
  'layoutSizingHorizontal',
  'layoutSizingVertical',
] as const;

function restoreFigmaLayoutState(
  record: SceneNode & Record<string, unknown>,
  values: ReadonlyMap<string, unknown>,
): boolean {
  const targetMode = values.get('layoutMode');
  if (
    targetMode !== 'NONE' &&
    targetMode !== 'HORIZONTAL' &&
    targetMode !== 'VERTICAL'
  ) {
    return false;
  }

  const restoreCommonAutoLayout = (): void => {
    for (const key of FIGMA_COMMON_AUTO_LAYOUT_KEYS) {
      if (values.has(key)) Reflect.set(record, key, values.get(key));
    }
  };
  const restoreWrappedCounterAxis = (): void => {
    for (const key of ['counterAxisSpacing', 'counterAxisAlignContent']) {
      if (values.has(key)) Reflect.set(record, key, values.get(key));
    }
  };

  if (targetMode === 'NONE') {
    if (record.layoutMode !== 'NONE') {
      restoreCommonAutoLayout();
      if (record.layoutMode === 'HORIZONTAL' && record.layoutWrap === 'WRAP') {
        restoreWrappedCounterAxis();
        Reflect.set(record, 'layoutWrap', 'NO_WRAP');
      }
      Reflect.set(record, 'layoutMode', 'NONE');
    }
    return true;
  }

  if (record.layoutMode === 'HORIZONTAL' && record.layoutWrap === 'WRAP') {
    restoreWrappedCounterAxis();
    if (targetMode !== 'HORIZONTAL') {
      Reflect.set(record, 'layoutWrap', 'NO_WRAP');
    }
  }
  Reflect.set(record, 'layoutMode', targetMode);
  restoreCommonAutoLayout();
  if (targetMode !== 'HORIZONTAL') return true;

  const targetWrap = values.get('layoutWrap');
  if (targetWrap !== 'NO_WRAP' && targetWrap !== 'WRAP') return true;
  Reflect.set(record, 'layoutWrap', targetWrap);
  if (targetWrap !== 'WRAP') return true;
  restoreWrappedCounterAxis();
  return true;
}

const restoreFigmaNode = (handle: SceneNode, raw: unknown): void => {
  const checkpoint = raw as ImmediateCheckpoint;
  const node = writable(handle);
  node.resize(checkpoint.width, checkpoint.height);
  const record = handle as SceneNode & Record<string, unknown>;
  const restoredContainerLayout = restoreFigmaLayoutState(
    record,
    checkpoint.values,
  );
  for (const [key, value] of checkpoint.values) {
    if (
      !restoredContainerLayout ||
      !FIGMA_AUTO_LAYOUT_CONTAINER_KEYS.has(key)
    ) {
      Reflect.set(record, key, value);
    }
  }
  if (checkpoint.componentValues && 'setProperties' in handle)
    handle.setProperties(checkpoint.componentValues);
  if (checkpoint.parent) {
    if (checkpoint.index >= 0)
      checkpoint.parent.insertChild(checkpoint.index, handle);
    else checkpoint.parent.appendChild(handle);
  }
  for (const descendant of checkpoint.descendants)
    restoreFigmaNode(descendant.handle, descendant.checkpoint);
};

const asChildrenParent = (
  parent: SceneNode | null,
  figma: PluginAPI,
): BaseNode & ChildrenMixin => {
  const target: BaseNode = parent ?? figma.currentPage;
  if (!('appendChild' in target) || !('insertChild' in target)) {
    throw new Unavailable(
      'node.reparent',
      'figma',
      `node "${target.id}" cannot contain children`,
    );
  }
  return target;
};

const placeFigmaNode = (
  handle: SceneNode,
  parent: SceneNode | null,
  index: number | undefined,
  figma: PluginAPI,
): void => {
  const target = asChildrenParent(parent, figma);
  if (index === undefined) target.appendChild(handle);
  else target.insertChild(index, handle);
};

const writableText = (handle: SceneNode): WritableTextNode => {
  if (handle.type !== 'TEXT') {
    throw new Unavailable(
      'text.setCharacters',
      'figma',
      `characters require a text node; got "${handle.type}"`,
    );
  }
  return handle as TextNode & WritableTextNode;
};

const imageFitToFigma = (fit: ImageFit): ImagePaint['scaleMode'] => {
  switch (fit) {
    case 'contain':
      return 'FIT';
    case 'cover':
      return 'FILL';
    case 'crop':
      return 'CROP';
    case 'tile':
      return 'TILE';
    case 'fill':
      throw new Unavailable(
        'node.imageFit',
        'figma',
        'Figma has no stretch image mode equivalent to image-node fit "fill"',
      );
  }
};

const figmaImagePaintIndex = (handle: SceneNode): number => {
  const indices = writable(handle).fills.flatMap((paint, index) =>
    paint.type === 'IMAGE' ? [index] : [],
  );
  if (indices.length === 0) {
    throw new Unavailable(
      'node.imageAdjust',
      'figma',
      `node "${handle.id}" has no image paint`,
    );
  }
  if (indices.length > 1) {
    throw new Unavailable(
      'node.imageAdjust',
      'figma',
      `node "${handle.id}" has multiple image paints; a dedicated image-node patch has no unambiguous target`,
    );
  }
  return indices[0]!;
};

const setFigmaImageProperties = (
  handle: SceneNode,
  value: ImageNodePropertiesPatch,
): void => {
  const node = writable(handle);
  const index = figmaImagePaintIndex(handle);
  const current = node.fills[index]!;
  if (current.type !== 'IMAGE')
    throw new Unavailable(
      'node.imageAdjust',
      'figma',
      'image paint disappeared during update',
    );
  const next: ImagePaint = {
    ...current,
    ...(value.fit === undefined
      ? {}
      : { scaleMode: imageFitToFigma(value.fit) }),
    ...(!('adjustments' in value)
      ? {}
      : {
          filters:
            value.adjustments === null || value.adjustments === undefined
              ? undefined
              : neutralAdjustmentsToFigma(value.adjustments),
        }),
    ...(!('cropTransform' in value)
      ? {}
      : {
          imageTransform:
            value.cropTransform === null || value.cropTransform === undefined
              ? undefined
              : cropToFigmaTransform(value.cropTransform),
        }),
    ...(!('tileScale' in value)
      ? {}
      : { scalingFactor: value.tileScale ?? undefined }),
  };
  node.fills = node.fills.map((paint, paintIndex) =>
    paintIndex === index ? next : paint,
  );
};

const figmaPrimaryAlign = (
  value: FlexLayoutConfig,
): FigmaFlexContainer['primaryAxisAlignItems'] => {
  if (value.distribution.mode === 'between') return 'SPACE_BETWEEN';
  if (value.distribution.mode === 'around') return 'SPACE_AROUND';
  if (value.distribution.mode === 'evenly') return 'SPACE_EVENLY';
  const alignment =
    value.direction === 'horizontal'
      ? value.alignment.horizontal
      : value.alignment.vertical;
  switch (alignment) {
    case 'start':
      return 'MIN';
    case 'center':
      return 'CENTER';
    case 'end':
      return 'MAX';
    case 'baseline':
      throw new Unavailable(
        'node.autoLayoutFlex',
        'figma',
        'baseline is only valid on the counter axis',
      );
  }
};

const assertFigmaFlexLayout = (value: FlexLayoutConfig): void => {
  // Resolve every host-specific enum during preflight so no Figma node is
  // created before an unsupported value is discovered.
  figmaPrimaryAlign(value);
  if (value.counterAxis.gap !== undefined && value.counterAxis.gap < 0) {
    throw new Unavailable(
      'node.autoLayoutFlex',
      'figma',
      'Figma counter-axis spacing must be non-negative',
    );
  }
  if (value.direction === 'vertical' && value.wrap) {
    throw new Unavailable(
      'node.autoLayoutFlex',
      'figma',
      'Figma supports wrapping only for horizontal Auto Layout',
    );
  }
};

const figmaFlexContainer = (handle: SceneNode): FigmaFlexContainer => {
  if (!('layoutMode' in handle) || handle.type === 'INSTANCE') {
    throw new Unavailable(
      'node.autoLayoutFlex',
      'figma',
      `flex layout requires an editable frame-like node; got "${handle.type}"`,
    );
  }
  return handle as SceneNode & FigmaFlexContainer;
};

const figmaFlexChild = (handle: SceneNode): FigmaFlexChild =>
  handle as SceneNode & FigmaFlexChild;

const figmaChildSizing = (value: FlexChildSizing): 'FIXED' | 'HUG' | 'FILL' => {
  switch (value) {
    case 'fixed':
      return 'FIXED';
    case 'hug':
      return 'HUG';
    case 'fill':
      return 'FILL';
  }
};

const setFigmaFlexLayout = (
  handle: SceneNode,
  value: FlexLayoutConfig,
): void => {
  assertFigmaFlexLayout(value);
  const node = figmaFlexContainer(handle);
  if (
    value.direction === 'vertical' &&
    node.layoutMode === 'HORIZONTAL' &&
    node.layoutWrap === 'WRAP'
  ) {
    // Figma rejects a vertical layout while wrap is active. Disable wrap while
    // the node is still horizontal, before changing its direction.
    node.layoutWrap = 'NO_WRAP';
  }
  node.layoutMode =
    value.direction === 'horizontal' ? 'HORIZONTAL' : 'VERTICAL';
  node.primaryAxisAlignItems = figmaPrimaryAlign(value);
  const cross =
    value.direction === 'horizontal'
      ? value.alignment.vertical
      : value.alignment.horizontal;
  node.counterAxisAlignItems =
    cross === 'start'
      ? 'MIN'
      : cross === 'center'
        ? 'CENTER'
        : cross === 'end'
          ? 'MAX'
          : 'BASELINE';
  node.paddingTop = value.padding.top;
  node.paddingRight = value.padding.right;
  node.paddingBottom = value.padding.bottom;
  node.paddingLeft = value.padding.left;
  node.itemSpacing = value.distribution.gap;
  node.itemReverseZIndex = value.stacking === 'first-on-top';
  node.strokesIncludedInLayout = value.strokesIncludedInLayout;
  if (value.direction === 'horizontal') {
    node.layoutWrap = value.wrap ? 'WRAP' : 'NO_WRAP';
    if (value.wrap) {
      node.counterAxisSpacing = value.counterAxis.gap ?? null;
      node.counterAxisAlignContent =
        value.counterAxis.mode === 'space-between' ? 'SPACE_BETWEEN' : 'AUTO';
    }
  }
  node.layoutSizingHorizontal =
    value.sizing.horizontal === 'fixed' ? 'FIXED' : 'HUG';
  node.layoutSizingVertical =
    value.sizing.vertical === 'fixed' ? 'FIXED' : 'HUG';
};

const assertFigmaFlexChild = (_value: FlexChildLayoutConfig): void => {};

const setFigmaFlexChild = (
  handle: SceneNode,
  parent: SceneNode,
  value: FlexChildLayoutConfig,
): void => {
  assertFigmaFlexChild(value);
  const container = figmaFlexContainer(parent);
  if (handle.parent !== parent) {
    throw new Unavailable(
      'node.autoLayoutFlexChild',
      'figma',
      `node "${handle.id}" is not a direct child of "${parent.id}"`,
    );
  }
  if (container.layoutMode === 'NONE') {
    throw new Unavailable(
      'node.autoLayoutFlexChild',
      'figma',
      `parent "${parent.id}" has no flex layout`,
    );
  }
  const requestsHug =
    value.sizing.horizontal === 'hug' || value.sizing.vertical === 'hug';
  const canHug =
    handle.type === 'TEXT' ||
    ('layoutMode' in handle && handle.layoutMode !== 'NONE');
  if (requestsHug && !canHug) {
    throw new Unavailable(
      'node.autoLayoutFlexChild',
      'figma',
      `HUG sizing requires a text node or an auto-layout frame; got "${handle.type}"`,
    );
  }
  const child = figmaFlexChild(handle);
  child.layoutSizingHorizontal = figmaChildSizing(value.sizing.horizontal);
  child.layoutSizingVertical = figmaChildSizing(value.sizing.vertical);
  child.layoutPositioning =
    value.participation === 'absolute' ? 'ABSOLUTE' : 'AUTO';
  child.minWidth = value.bounds.horizontal.min ?? null;
  child.maxWidth = value.bounds.horizontal.max ?? null;
  child.minHeight = value.bounds.vertical.min ?? null;
  child.maxHeight = value.bounds.vertical.max ?? null;
};

/** Narrow a `BaseNode` to the read-only scalar surface {@link toSnapshot} reads (same single-`as` intersection shim as {@link writable}). */
const asReadable = (node: BaseNode): ReadableNode =>
  node as BaseNode & ReadableNode;

// ---------------------------------------------------------------------------
// Single-source throwing checks.
//
// Each "what can this op NOT map?" decision lives in exactly ONE place below and
// is consumed by BOTH the engine's mutating apply path (via the `set*` members)
// and its pure read-only pre-flight (via the `assert*` members). The two passes
// therefore can never diverge: adding a new mappable scalar / node kind / paint
// case updates a single registry (or the single converter) and both pick it up.
// ---------------------------------------------------------------------------

/**
 * `NodeKind` → figma factory. The Record's keys are the SOLE source of truth for
 * "which node kinds are creatable" — a new `NodeKind` in the union fails
 * compilation here until it gets a factory, and `assertKnownNodeKind` derives its
 * membership check from the same object.
 */
const NODE_FACTORIES: Record<NodeKind, (figma: PluginAPI) => SceneNode> = {
  rect: (f) => f.createRectangle(),
  ellipse: (f) => f.createEllipse(),
  frame: (f) => f.createFrame(),
  text: (f) => f.createText(),
  line: (f) => f.createLine(),
};

const assertKnownNodeKind = (kind: NodeKind): void => {
  if (!(kind in NODE_FACTORIES)) {
    throw new Unavailable(
      'node.create',
      'figma',
      `unknown node kind: ${JSON.stringify(kind)}`,
    );
  }
};

type ScalarValue = number | string | boolean;
type ScalarSetter = (node: WritableNode, value: ScalarValue) => void;

/**
 * Mappable scalar prop → its writer. The Record's keys are the SOLE source of
 * truth for "which scalars have a faithful figma mapping". `scalarSetter`
 * resolves a writer or throws, so the validate pass and the apply pass share the
 * exact same allowlist and error.
 */
const SCALAR_SETTERS: Record<string, ScalarSetter> = {
  x: (n, v) => {
    n.x = v as number;
  },
  y: (n, v) => {
    n.y = v as number;
  },
  rotation: (n, v) => {
    n.rotation = v as number;
  },
  width: (n, v) => {
    n.resize(v as number, n.height);
  },
  height: (n, v) => {
    n.resize(n.width, v as number);
  },
  name: (n, v) => {
    n.name = v as string;
  },
  opacity: (n, v) => {
    n.opacity = v as number;
  },
  visible: (n, v) => {
    n.visible = v as boolean;
  },
  locked: (n, v) => {
    n.locked = v as boolean;
  },
  // `MinimalBlendMixin.blendMode` is on every scene node — the neutral 16 lowercase
  // CSS modes are a strict subset of Figma's UPPERCASE set, so the casing map is
  // lossless (see `neutralBlendModeToFigma`).
  blendMode: (n, v) => {
    n.blendMode = neutralBlendModeToFigma(v as string);
  },
};

/**
 * Resolve the writer for a scalar prop, or throw the honest degrade.
 *
 * `clipContent` is NOT in this registry — it is a frame-only, handle-dependent
 * write (Figma spells it `clipsContent`), routed by `setScalar` through
 * {@link setClipsContent} so its container guard fires at APPLY (not pre-flight).
 */
const scalarSetter = (prop: string): ScalarSetter => {
  const setter = SCALAR_SETTERS[prop];
  if (!setter) {
    // characters (async setter) — no faithful converter yet, so degrade honestly
    // instead of writing garbage.
    throw new Unavailable(
      'node.' + prop,
      'figma',
      `scalar "${prop}" has no faithful figma mapping yet`,
    );
  }
  return setter;
};

/**
 * Frame-only `clipsContent` write. `clipsContent` lives on `BaseFrameMixin`, so
 * only a frame (or another container) carries it — the `'clipsContent' in handle`
 * check narrows the `SceneNode` union to those members (no cast) AND rejects a
 * non-container target with a typed {@link Unavailable}. Native Figma would
 * silently no-op the assignment on a rect/ellipse; we throw instead (never silent).
 * The container-ness is a live-handle fact, so this can only be decided at apply —
 * `assertScalar('clipContent')` passes pre-flight, mirroring the layout-grids /
 * component-property handle-dependent guards.
 */
const setClipsContent = (handle: SceneNode, value: boolean): void => {
  if (!('clipsContent' in handle)) {
    throw new Unavailable(
      'node.clipContent',
      'figma',
      `clipsContent requires a frame; got "${handle.type}"`,
    );
  }
  handle.clipsContent = value;
};

const applyCorner = (node: WritableNode, value: CornerRadius): void => {
  if (typeof value === 'number') {
    node.cornerRadius = value;
    return;
  }
  const [tl, tr, br, bl] = value; // [topLeft, topRight, bottomRight, bottomLeft]
  node.topLeftRadius = tl;
  node.topRightRadius = tr;
  node.bottomRightRadius = br;
  node.bottomLeftRadius = bl;
};

// ---------------------------------------------------------------------------
// Reads + capability profile.
// ---------------------------------------------------------------------------

/** The read-only scalar surface the adapter reads to build a {@link NodeSnapshot}. */
interface ReadableNode {
  readonly type: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
  readonly name: string;
  readonly opacity: number;
  readonly visible: boolean;
  readonly locked: boolean;
}

const FIGMA_TYPE_TO_KIND: Record<string, ReadableNodeKind> = {
  RECTANGLE: 'rect',
  ELLIPSE: 'ellipse',
  FRAME: 'frame',
  TEXT: 'text',
  LINE: 'line',
  // Parametric radial shapes are READ-only in the neutral model — the create
  // surface's `NodeKind` is deliberately narrow, but hydrating an existing
  // polygon/star must map its KIND instead of throwing (never-silent). The
  // parametric params (`pointCount` / `innerRadius`) aren't carried by
  // `NodeSnapshot` yet — that write/round-trip surface is deferred.
  POLYGON: 'polygon',
  STAR: 'star',
};

const figmaTypeToKind = (type: string): ReadableNodeKind => {
  const kind = FIGMA_TYPE_TO_KIND[type];
  if (kind === undefined) {
    throw new Unavailable(
      'node.hydrate',
      'figma',
      `figma node type "${type}" is not a mappable neutral kind`,
    );
  }
  return kind;
};

const toSnapshot = (id: NodeId, node: BaseNode): NodeSnapshot => {
  const n = asReadable(node);
  return {
    id,
    kind: figmaTypeToKind(n.type),
    x: n.x,
    y: n.y,
    width: n.width,
    height: n.height,
    rotation: n.rotation,
    name: n.name,
    opacity: n.opacity,
    visible: n.visible,
    locked: n.locked,
  };
};

/**
 * Figma's capability profile, derived from the ONE per-host support table in the
 * descriptor (never a parallel list). `map` → native, `emulate`/`degrade` →
 * emulated, `unavailable`/unknown → none (and `has === false`).
 */
const figmaCapabilities = (): Capabilities => {
  const support = (c: Capability) => supportFor(String(c), 'figma');
  return {
    host: 'figma',
    has: (c) => {
      const s = support(c);
      return s !== undefined && s !== 'unavailable';
    },
    fidelity: (c) => {
      const s = support(c);
      if (s === undefined || s === 'unavailable') return 'none';
      return s === 'map' ? 'native' : 'emulated';
    },
  };
};

/**
 * The ONLY figma-specific backend code. Everything host-neutral (op dispatch,
 * atomic pre-flight, external-ref pre-hydration, commit) lives in the shared
 * engine (`../engine.ts`); this adapter just answers each host primitive. A
 * degrade we lack a converter for surfaces a typed {@link Unavailable} — never a
 * silent no-op.
 */
export function figmaAdapter(
  figma: PluginAPI,
): HostAdapter<SceneNode, VariableCollection, Variable> {
  let tmp = 0;
  const pendingText = new Map<SceneNode, string>();
  return {
    host: 'figma',
    capabilities: figmaCapabilities(),
    pluginData: {
      setPrivate: (handle, key, value) => handle.setPluginData(key, value),
      setShared: (handle, namespace, key, value) =>
        handle.setSharedPluginData(namespace, key, value),
      assertPrivate: (key, value) => {
        if (!figma.pluginId)
          throw new Unavailable(
            'pluginData.set',
            'figma',
            'private plugin data requires an installed plugin identity',
          );
        assertValidPluginData(
          validatePrivatePluginDataEntry({
            pluginId: figma.pluginId,
            key,
            value,
          }),
        );
      },
      assertShared: (namespace, key, value) => {
        assertValidPluginData(
          validateSharedPluginDataEntry({ namespace, key, value }),
        );
      },
      checkpoint: (handle, op) =>
        op.kind === 'set-private-plugin-data'
          ? { kind: op.kind, key: op.key, value: handle.getPluginData(op.key) }
          : {
              kind: op.kind,
              namespace: op.namespace,
              key: op.key,
              value: handle.getSharedPluginData(op.namespace, op.key),
            },
      restore: (handle, checkpoint) => {
        const saved = checkpoint as
          | { kind: 'set-private-plugin-data'; key: string; value: string }
          | {
              kind: 'set-shared-plugin-data';
              namespace: string;
              key: string;
              value: string;
            };
        if (saved.kind === 'set-private-plugin-data')
          handle.setPluginData(saved.key, saved.value);
        else
          handle.setSharedPluginData(saved.namespace, saved.key, saved.value);
      },
    },
    variables: {
      createSet: (name) => figma.variables.createVariableCollection(name),
      createVariable: (set, name, value) => {
        const variable = figma.variables.createVariable(
          name,
          set,
          value.type === 'number' ? 'FLOAT' : 'COLOR',
        );
        const hostValue: VariableValue =
          value.type === 'number'
            ? value.value
            : (() => {
                const { color, opacity } = hexToFigmaRGB(value.value);
                return { ...color, a: opacity };
              })();
        variable.setValueForMode(set.defaultModeId, hostValue);
        return variable;
      },
      removeSet: (set) => set.remove(),
      assertSet: (_name) => {},
      assertVariable: (_name, value) => {
        if (value.type === 'color') hexToFigmaRGB(value.value);
      },
    },

    createNode: (kind) => {
      assertKnownNodeKind(kind);
      const node = NODE_FACTORIES[kind](figma);
      figma.currentPage.appendChild(node);
      return node;
    },
    placeNode: (handle, parent, index) =>
      placeFigmaNode(handle, parent, index, figma),
    groupNodes: (handles, parent, index) =>
      figma.group(handles, asChildrenParent(parent, figma), index),
    ungroup: (handle) => {
      if (handle.type !== 'GROUP') {
        throw new Unavailable(
          'node.ungroup',
          'figma',
          `ungroup requires a group; got "${handle.type}"`,
        );
      }
      figma.ungroup(handle);
    },
    setScalar: (handle, prop, value) => {
      if (prop === 'clipContent') {
        setClipsContent(handle, value as boolean);
        return [];
      }
      scalarSetter(prop)(writable(handle), value);
      return [];
    },
    setFills: (handle, paints) => {
      // figmaConverter.paintToHost throws a typed Unavailable for radial gradients — let it propagate.
      // Figma paint conversion is lossless, so no soft degrades to report.
      writable(handle).fills = paints.map(
        (p) => figmaConverter.paintToHost(p).value,
      );
      return [];
    },
    setStrokes: (handle, strokes) => {
      const node = writable(handle);
      if (strokes.length === 0) {
        node.strokes = []; // empty = clear (a create starts empty; an edit clears)
        return [];
      }
      // figma shares ONE node-level weight/align/dash/cap across all paints; the
      // divergence guard inside convertFigmaStrokes already rejected a set that
      // disagrees, so the first converted stroke's scalars stand for the whole set.
      const { figmaStrokes, degrades } = convertFigmaStrokes(strokes);
      const first = figmaStrokes[0]!;
      node.strokes = figmaStrokes.map((fs) => fs.paint);
      node.strokeWeight = first.weight;
      node.strokeAlign = first.align;
      // Per-side widths are node-level replacement state too (IndividualStrokesMixin).
      // Apply the individual edge weights when present; otherwise RESET all four to
      // the uniform `weight` so a per-side set from a previous write can't survive a
      // later uniform one — same stale-reset discipline as dashPattern/strokeCap.
      const perSide = first.perSideWeight;
      node.strokeTopWeight = perSide?.top ?? first.weight;
      node.strokeRightWeight = perSide?.right ?? first.weight;
      node.strokeBottomWeight = perSide?.bottom ?? first.weight;
      node.strokeLeftWeight = perSide?.left ?? first.weight;
      // These are node-level replacement state in Figma. Reset them when the
      // neutral replacement is solid or omits a cap; otherwise stale values from
      // the previous stroke set survive and reappear on later dashed writes.
      node.dashPattern = first.dashPattern ?? [];
      node.strokeCap = first.cap ?? 'NONE';
      return degrades;
    },
    setEffects: (handle, effects) => {
      // figma's `BlendMixin.effects` is the native effect array; the four neutral
      // kinds map 1:1 to figma's four (effectToHost is lossless — no soft degrades).
      writable(handle).effects = effects.map(
        (e) => figmaConverter.effectToHost(e).value,
      );
      return [];
    },
    setText: (handle, characters) => {
      writableText(handle);
      pendingText.set(handle, characters);
      return [
        {
          field: 'textStructure',
          from: 'styled text ranges',
          to: 'plain text replacement',
          reason:
            'Figma resets character-range styles when characters are replaced',
        },
      ];
    },
    setImageProperties: (handle, value) => {
      setFigmaImageProperties(handle, value);
      return [];
    },
    setFlexLayout: (handle, value) => {
      setFigmaFlexLayout(handle, value);
      return [];
    },
    setFlexChild: (handle, parent, value) => {
      setFigmaFlexChild(handle, parent, value);
      return [];
    },
    setCorner: (handle, value) => {
      applyCorner(writable(handle), value);
      return [];
    },
    setConstraints: (handle, value) => {
      writable(handle).constraints = {
        horizontal: neutralConstraintToFigma(value.horizontal),
        vertical: neutralConstraintToFigma(value.vertical),
      };
      return [];
    },
    setLayoutGrids: (handle, value) => {
      // figma's `FrameNode.layoutGrids` is the native overlay array; the neutral
      // superset maps 1:1 outbound (neutralLayoutGridsToFigma never degrades — only
      // an unmappable color would throw InvalidPaintError). A non-frame handle
      // surfaces figma's own runtime error at the assignment, not a silent drop.
      writable(handle).layoutGrids = neutralLayoutGridsToFigma(value);
      return [];
    },
    setComponentProperty: (handle, defId, value) => {
      // figma's `InstanceNode.setProperties({ [name]: value })` — the neutral
      // `defId` IS the figma property name (VARIANT axis or a `#X:Y`-suffixed
      // typed prop). Only an instance carries `setProperties`; the `in` guard
      // narrows the `SceneNode` union to `InstanceNode` so the call is typed with
      // NO cast. A non-instance target is REJECTED with a typed `Unavailable`
      // (never a silent no-op — see the recorder note; the op is always emitted,
      // the host adapter is where a non-instance target is refused).
      if (!('setProperties' in handle)) {
        throw new Unavailable(
          'node.componentProperties',
          'figma',
          `setProperties requires an instance node; got "${handle.type}"`,
        );
      }
      handle.setProperties({ [defId]: value });
      return [];
    },
    remove: (handle) => {
      writable(handle).remove();
    },

    assertNodeKind: assertKnownNodeKind,
    assertPlacement: (_index) => {},
    assertGroup: (_count, _index) => {},
    assertUngroup: () => {},
    assertScalar: (prop, value) => {
      // Prop-NAME allowlist: `clipContent` is frame-only; whether the TARGET is a
      // frame is a live-handle fact, so that guard fires at apply (see
      // setClipsContent), not here — everything else resolves-or-throws its writer.
      if (prop !== 'clipContent') scalarSetter(prop);
      // Prop-VALUE domain (mirrors the mutator's value throw — blendMode's neutral 16).
      assertScalarValue('figma', prop, value);
    },
    assertFills: (paints) => {
      // Run the converter and DISCARD — throws the same typed Unavailable (radial
      // gradient) / InvalidPaintError (bad hex) the write path throws, no node touched.
      for (const paint of paints) figmaConverter.paintToHost(paint);
    },
    assertStrokes: (strokes) => {
      // Mirror setStrokes WITHOUT a handle: run the converter per stroke (throws the
      // same typed Unavailable — a non-zero dashPhase) AND the multi-stroke
      // divergence check, so a divergent set is rejected in pre-flight before any
      // node is materialized (preserves the no-orphan guarantee). Discard the result.
      convertFigmaStrokes(strokes);
    },
    assertEffects: (effects) => {
      // Mirror setEffects WITHOUT a handle: run the converter per effect and DISCARD.
      // figma maps all four neutral kinds, so this never throws today — kept for
      // parity with the fills/strokes pre-flight (a future unmappable kind throws here).
      for (const e of effects) figmaConverter.effectToHost(e);
    },
    assertText: (_characters) => {},
    assertImageProperties: (value) => {
      if (value.fit !== undefined) imageFitToFigma(value.fit);
    },
    assertFlexLayout: assertFigmaFlexLayout,
    assertFlexChild: assertFigmaFlexChild,
    assertCorner: (_value) => {
      // corner is always mappable on figma (uniform + per-corner) — no degrade.
    },
    assertConstraints: (_value: Constraints) => {
      // figma's 5-value model is the neutral model 1:1 — always mappable.
    },
    assertLayoutGrids: (value: NeutralLayoutGrid[]) => {
      // Run the (outbound-total) converter and DISCARD — throws the same
      // InvalidPaintError the write path would on a malformed grid color, no
      // node touched. The frame-only handle check surfaces at apply (figma's own
      // runtime error on a non-frame), matching the setComponentProperty pattern.
      neutralLayoutGridsToFigma(value);
    },
    assertComponentProperty: (_defId, _value) => {
      // figma has the native typed model (instance.setProperties) — always mappable
      // in pre-flight (which is handle-free). Whether the TARGET is an instance is a
      // handle-dependent fact, so a non-instance node is rejected at apply with a
      // typed Unavailable (see setComponentProperty), never a silent no-op.
    },
    assertTarget: (handle, op) => {
      if (
        op.kind === 'set-scalar' &&
        op.prop === 'clipContent' &&
        !('clipsContent' in handle)
      ) {
        throw new Unavailable(
          'node.clipContent',
          'figma',
          `clipsContent requires a frame; got "${handle.type}"`,
        );
      }
      if (op.kind === 'set-layout-grids' && !('layoutGrids' in handle)) {
        throw new Unavailable(
          'node.layoutGrids',
          'figma',
          `layout grids require a frame; got "${handle.type}"`,
        );
      }
      if (
        op.kind === 'set-component-property' &&
        !('setProperties' in handle)
      ) {
        throw new Unavailable(
          'node.componentProperties',
          'figma',
          `setProperties requires an instance node; got "${handle.type}"`,
        );
      }
      if (op.kind === 'set-text' && handle.type !== 'TEXT') {
        throw new Unavailable(
          'text.setCharacters',
          'figma',
          `characters require a text node; got "${handle.type}"`,
        );
      }
      if (op.kind === 'set-image-properties') figmaImagePaintIndex(handle);
      if (op.kind === 'set-flex-layout') figmaFlexContainer(handle);
      if (op.kind === 'ungroup' && handle.type !== 'GROUP') {
        throw new Unavailable(
          'node.ungroup',
          'figma',
          `ungroup requires a group; got "${handle.type}"`,
        );
      }
    },
    checkpoint: checkpointFigmaNode,
    restore: restoreFigmaNode,

    resolveExisting: async (id) => {
      const node = await figma.getNodeByIdAsync(String(id));
      return node ? (node as SceneNode) : null;
    },
    hydrate: async (ids) => {
      const out = new Map<NodeId, NodeSnapshot>();
      for (const id of ids) {
        const node = await figma.getNodeByIdAsync(String(id));
        if (node) out.set(id, toSnapshot(id, node));
      }
      return out;
    },
    selection: async () => figma.currentPage.selection.map((n) => nodeId(n.id)),
    newId: () => nodeId(`figma-tmp-${++tmp}`),
    flush: async () => {
      const writes = [...pendingText];
      pendingText.clear();
      for (const [handle, characters] of writes) {
        const text = writableText(handle);
        const fonts =
          text.characters.length > 0
            ? text.getRangeAllFontNames(0, text.characters.length)
            : text.fontName === figma.mixed
              ? []
              : [text.fontName];
        const unique = new Map(
          fonts.map((font) => [`${font.family}\u0000${font.style}`, font]),
        );
        for (const font of unique.values()) await figma.loadFontAsync(font);
        text.characters = characters;
      }
    },
    rollback: async () => {
      pendingText.clear();
    },
  };
}

/**
 * Convert every neutral stroke to a {@link FigmaStroke} AND enforce figma's SINGLE
 * node-level scalar model. A figma node shares ONE `strokeWeight` / `strokeAlign` /
 * `dashPattern` / `strokeCap` across ALL its paints, so a multi-stroke set whose
 * members DISAGREE on any of those scalars can't map faithfully — a typed
 * {@link Unavailable} (via {@link assertUniformFigmaStrokeScalars}), never a silent
 * scalar drop. Returns the converted strokes + the accumulated soft degrades (figma
 * stroke conversion is lossless today, so `degrades` is empty — the envelope shape
 * is kept for parity + any future degrade producer). Empty input yields empty arrays.
 * Shared by BOTH `setStrokes` (apply) and `assertStrokes` (pre-flight) so the two
 * passes can never diverge; the per-stroke `figmaConverter.strokeToHost` throws a
 * non-zero-dashPhase Unavailable in both.
 */
function convertFigmaStrokes(strokes: Stroke[]): {
  figmaStrokes: FigmaStroke[];
  degrades: DegradeDetail[];
} {
  const figmaStrokes: FigmaStroke[] = [];
  const degrades: DegradeDetail[] = [];
  for (const s of strokes) {
    const converted = figmaConverter.strokeToHost(s);
    figmaStrokes.push(converted.value);
    degrades.push(...converted.degrades);
  }
  assertUniformFigmaStrokeScalars(figmaStrokes);
  return { figmaStrokes, degrades };
}

/** Two figma dash patterns are equal when both absent, or same length + same elements. */
function sameDashPattern(
  a: number[] | undefined,
  b: number[] | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Two figma per-side weight sets are equal when both absent, or all four sides match. */
function samePerSide(
  a: FigmaStroke['perSideWeight'],
  b: FigmaStroke['perSideWeight'],
): boolean {
  if (a === undefined || b === undefined) return a === b;
  return (
    a.top === b.top &&
    a.right === b.right &&
    a.bottom === b.bottom &&
    a.left === b.left
  );
}

/**
 * Reject a multi-stroke set whose paints disagree on ANY node-level scalar figma
 * shares (weight / align / dashPattern / cap / per-side weights) — see
 * {@link convertFigmaStrokes}. figma shares ONE per-side weight set (IndividualStrokes)
 * across all paints too, so members that disagree on it can't map faithfully. A
 * single stroke (or none) can never diverge, so it always passes.
 */
function assertUniformFigmaStrokeScalars(
  figmaStrokes: readonly FigmaStroke[],
): void {
  const first = figmaStrokes[0];
  if (first === undefined) return;
  for (let i = 1; i < figmaStrokes.length; i++) {
    const fs = figmaStrokes[i]!;
    if (
      fs.weight !== first.weight ||
      fs.align !== first.align ||
      fs.cap !== first.cap ||
      !sameDashPattern(fs.dashPattern, first.dashPattern) ||
      !samePerSide(fs.perSideWeight, first.perSideWeight)
    ) {
      throw new Unavailable(
        'node.stroke',
        'figma',
        'figma shares one node-level strokeWeight/strokeAlign/dashPattern/strokeCap/per-side weight set across all paints; the strokes disagree on a scalar',
      );
    }
  }
}

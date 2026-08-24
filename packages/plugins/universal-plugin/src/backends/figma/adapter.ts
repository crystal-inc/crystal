/// <reference types="@figma/plugin-typings" />
import { type CornerRadius, type NodeId, type NodeKind, type NodeSnapshot, type ReadableNodeKind, nodeId } from '../../ir/operation';
import type {
  ComponentPropertyType,
  ComponentPropertyValue,
  DroppedNode,
  PageNodeSnapshot,
  UnreadableValue,
} from '../../ir/read';
import { type Capabilities, type Capability } from '../../capabilities';
import type { Stroke } from '../../stroke';
import type { Constraints } from '../../constraints';
import type { LayoutGrid as NeutralLayoutGrid } from '../../layoutGrid';
import type { DegradeDetail } from '../../degrade';
import { Unavailable, Unimplemented } from '../../errors';
import { supportFor } from '../../capabilities/descriptor';
import { figmaConverter, neutralScaleModeToFigma } from '../../convert/figma';
import {
  FIGMA_FLEX_MODES,
  FIGMA_IMAGE_SCALE_MODES,
  FIGMA_STROKE_ALIGNS,
  FIGMA_STROKE_CAPS,
  figmaScaleModeForFit,
  readFigmaFlexMode,
} from '../../vocabulary/figma';
import type { FigmaStroke, FigmaStrokeAlign } from '../../convert/figma';
import {
  figmaBlendModeToNeutral,
  figmaConstraintToNeutral,
  figmaLayoutGridsToNeutral,
  neutralBlendModeToFigma,
  neutralConstraintToFigma,
  neutralLayoutGridsToFigma,
} from '../../convert/figma';
import { assertScalarValue } from '../scalarValue';
import type { HostAdapter } from '../HostAdapter';
import type { ImageFit, ImageNodePropertiesPatch } from '../../image';
import { cropToFigmaTransform, neutralAdjustmentsToFigma } from '../../convert/figma/image';
import type { FlexChildLayoutConfig, FlexLayoutConfig } from '../../flexLayout';
import {
  figmaFlexChildToNeutral,
  figmaFlexLayoutToNeutral,
  neutralFlexCrossAlignToFigma,
  neutralFlexModeToFigma,
  neutralFlexPositioningToFigma,
  neutralFlexPrimaryAlignToFigma,
  neutralFlexSizingToFigma,
  type FigmaFlexChildProps,
  type FigmaFlexContainerProps,
} from '../../convert/figma/flexLayout';
import { hexToFigmaRGB } from '../../convert/figma/color';
import { validatePrivatePluginDataEntry, validateSharedPluginDataEntry } from '@crystal/plugin-runtime';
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

/**
 * The auto-layout surfaces, taken from the converter that owns both directions
 * of the mapping rather than restated here. Two copies of figma's own field list
 * would be free to disagree about which fields an auto layout even HAS, and the
 * read direction lives next to the write one for exactly that reason.
 */
interface FigmaFlexContainer extends WritableNode, FigmaFlexContainerProps {}

interface FigmaFlexChild extends WritableNode, FigmaFlexChildProps {}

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
const writable = (node: SceneNode): WritableNode => node as SceneNode & WritableNode;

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
  'x', 'y', 'rotation', 'name', 'opacity', 'visible', 'locked', 'blendMode',
  'fills', 'strokes', 'strokeWeight', 'strokeAlign', 'dashPattern', 'strokeCap',
  'strokeTopWeight', 'strokeRightWeight', 'strokeBottomWeight', 'strokeLeftWeight',
  'cornerRadius', 'topLeftRadius', 'topRightRadius', 'bottomRightRadius', 'bottomLeftRadius',
  'effects', 'constraints', 'layoutGrids', 'clipsContent', 'characters',
  'layoutMode', 'primaryAxisAlignItems', 'counterAxisAlignItems',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'itemSpacing', 'itemReverseZIndex',
  'layoutSizingHorizontal', 'layoutSizingVertical', 'layoutPositioning', 'layoutGrow', 'layoutAlign',
  'minWidth', 'maxWidth', 'minHeight', 'maxHeight',
] as const;

const checkpointFigmaNode = (handle: SceneNode): ImmediateCheckpoint => {
  const values = new Map<string, unknown>();
  const record = handle as SceneNode & Record<string, unknown>;
  for (const key of FIGMA_MUTABLE_KEYS) {
    // `in` deliberately, and this is the one place it is right: `record` is a
    // LIVE FIGMA NODE, whose properties are accessors on its prototype rather
    // than own properties, so `Object.hasOwn` would answer `false` for every one
    // of them. The key is safe because it comes from `FIGMA_MUTABLE_KEYS`, a
    // hand-written const array with no `Object.prototype` name in it.
    // eslint-disable-next-line prototype-chain/restricted-syntax -- prototype lookup on a host node is the intent; see above
    if (key in record) {
      const value = record[key];
      values.set(key, Array.isArray(value) ? [...value] : value && typeof value === 'object' ? { ...value } : value);
    }
  }
  const node = writable(handle);
  const componentValues =
    'setProperties' in handle && 'componentProperties' in handle
      ? Object.fromEntries(
          Object.entries(handle.componentProperties).map(([key, property]) => [key, property.value]),
        )
      : undefined;
  const parent = handle.parent && 'children' in handle.parent ? handle.parent : null;
  const index = parent ? parent.children.indexOf(handle) : -1;
  const descendants = 'children' in handle
    ? handle.children.map((child) => ({ handle: child, checkpoint: checkpointFigmaNode(child) }))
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

const restoreFigmaNode = (handle: SceneNode, raw: unknown): void => {
  const checkpoint = raw as ImmediateCheckpoint;
  const node = writable(handle);
  node.resize(checkpoint.width, checkpoint.height);
  const record = handle as SceneNode & Record<string, unknown>;
  for (const [key, value] of checkpoint.values) Reflect.set(record, key, value);
  if (checkpoint.componentValues && 'setProperties' in handle) handle.setProperties(checkpoint.componentValues);
  if (checkpoint.parent) {
    if (checkpoint.index >= 0) checkpoint.parent.insertChild(checkpoint.index, handle);
    else checkpoint.parent.appendChild(handle);
  }
  for (const descendant of checkpoint.descendants) restoreFigmaNode(descendant.handle, descendant.checkpoint);
};

const asChildrenParent = (parent: SceneNode | null, figma: PluginAPI): BaseNode & ChildrenMixin => {
  const target: BaseNode = parent ?? figma.currentPage;
  if (!('appendChild' in target) || !('insertChild' in target)) {
    throw new Unavailable('node.reparent', 'figma', `node "${target.id}" cannot contain children`);
  }
  return target;
};

const placeFigmaNode = (handle: SceneNode, parent: SceneNode | null, index: number | undefined, figma: PluginAPI): void => {
  const target = asChildrenParent(parent, figma);
  if (index === undefined) target.appendChild(handle);
  else target.insertChild(index, handle);
};

const writableText = (handle: SceneNode): WritableTextNode => {
  if (handle.type !== 'TEXT') {
    throw new Unavailable('text.setCharacters', 'figma', `characters require a text node; got "${handle.type}"`);
  }
  return handle as TextNode & WritableTextNode;
};

// Read out of the shared figma vocabulary, which carries the CSS `object-fit`
// word beside figma's own spelling for the same row. This used to be a second
// copy of that table — the same four cases, in the same direction, in a file the
// CRY-168 duplicate guard was not yet reading. `undefined` means figma has no
// scale mode producing that fit, which is true of exactly one value: CSS `fill`
// is a STRETCH, and figma's four modes cannot express one.
const imageFitToFigma = (fit: ImageFit): ImagePaint['scaleMode'] => {
  const mode = figmaScaleModeForFit(fit);
  if (mode === undefined) {
    // CSS `fill` has no scale-mode row of its own because Figma cannot express
    // it. It is still the same image-properties decision as the neighbouring
    // scale modes, so the refusal borrows their registry-backed capability.
    throw new Unavailable(FIGMA_IMAGE_SCALE_MODES.fill.capability, 'figma', `Figma has no stretch image mode equivalent to image-node fit "${fit}"`);
  }
  return neutralScaleModeToFigma(mode);
};

const figmaImagePaintIndex = (handle: SceneNode): number => {
  const indices = writable(handle).fills.flatMap((paint, index) => (paint.type === 'IMAGE' ? [index] : []));
  if (indices.length === 0) {
    throw new Unavailable('node.imageAdjust', 'figma', `node "${handle.id}" has no image paint`);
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

const setFigmaImageProperties = (handle: SceneNode, value: ImageNodePropertiesPatch): void => {
  const node = writable(handle);
  const index = figmaImagePaintIndex(handle);
  const current = node.fills[index]!;
  if (current.type !== 'IMAGE') throw new Unavailable('node.imageAdjust', 'figma', 'image paint disappeared during update');
  const next: ImagePaint = {
    ...current,
    ...(value.fit === undefined ? {} : { scaleMode: imageFitToFigma(value.fit) }),
    ...(!('adjustments' in value) ? {} : {
      filters: value.adjustments === null || value.adjustments === undefined
        ? undefined
        : neutralAdjustmentsToFigma(value.adjustments),
    }),
    ...(!('cropTransform' in value) ? {} : {
      imageTransform: value.cropTransform === null || value.cropTransform === undefined
        ? undefined
        : cropToFigmaTransform(value.cropTransform),
    }),
    ...(!('tileScale' in value) ? {} : { scalingFactor: value.tileScale ?? undefined }),
  };
  node.fills = node.fills.map((paint, paintIndex) => (paintIndex === index ? next : paint));
};

const figmaFlexContainer = (handle: SceneNode): FigmaFlexContainer => {
  if (!('layoutMode' in handle) || handle.type === 'INSTANCE') {
    throw new Unavailable('node.autoLayoutFlex', 'figma', `flex layout requires an editable frame-like node; got "${handle.type}"`);
  }
  return handle as SceneNode & FigmaFlexContainer;
};

const figmaFlexChild = (handle: SceneNode): FigmaFlexChild => handle as SceneNode & FigmaFlexChild;

/**
 * A container's own sizing, written WITHOUT destroying a fill the neutral value
 * never spoke about.
 *
 * Figma spells three values on one field and the neutral container sizing has
 * two, so `FILL` — this node filling its OWN parent — reads as `fixed`. Writing
 * that reading straight back turns `FILL` into `FIXED`, which is a layout
 * decision nobody made: an ordinary edit to a nested container's gap would have
 * silently unfilled it, and the flex-child config that carries the fill is only
 * sent when it CHANGED, so nothing put it back.
 *
 * So a neutral `fixed` means "not hugging", which a live `FILL` already
 * satisfies, and only `hug` and a genuine `fixed` are asserted. A real change
 * away from filling still crosses — as a flex-CHILD change, which is where the
 * neutral model puts it and what `setFigmaFlexChild` writes.
 */
const containerSizingOver = (
  current: FigmaFlexContainerProps['layoutSizingHorizontal'],
  value: FlexLayoutConfig['widthSizing'],
): FigmaFlexContainerProps['layoutSizingHorizontal'] => {
  if (value === 'hug') return neutralFlexSizingToFigma('hug');
  return current === neutralFlexSizingToFigma('fill') ? current : neutralFlexSizingToFigma('fixed');
};

const setFigmaFlexLayout = (handle: SceneNode, value: FlexLayoutConfig | null): void => {
  const node = figmaFlexContainer(handle);
  // Taking the layout away. Only the mode is written: figma keeps the paddings
  // and the gap on a frame that is no longer a container, and clearing them
  // would silently discard values the person set and may want back.
  if (value === null) {
    node.layoutMode = FIGMA_FLEX_MODES.none.figma;
    return;
  }
  node.layoutMode = neutralFlexModeToFigma(value.mode);
  node.primaryAxisAlignItems = neutralFlexPrimaryAlignToFigma(value.primaryAxisAlign);
  node.counterAxisAlignItems = neutralFlexCrossAlignToFigma(value.crossAxisAlign);
  node.paddingTop = value.paddingTop;
  node.paddingRight = value.paddingRight;
  node.paddingBottom = value.paddingBottom;
  node.paddingLeft = value.paddingLeft;
  node.itemSpacing = value.gap;
  node.itemReverseZIndex = value.itemReverseZIndex;
  node.layoutSizingHorizontal = containerSizingOver(node.layoutSizingHorizontal, value.widthSizing);
  node.layoutSizingVertical = containerSizingOver(node.layoutSizingVertical, value.heightSizing);
};

const assertFigmaFlexChild = (value: FlexChildLayoutConfig): void => {
  if (value.primaryGrow !== undefined && value.primaryGrow !== 1) {
    throw new Unavailable('node.autoLayoutFlexChild', 'figma', 'Figma supports only equal fill growth (grow = 1)');
  }
};

const setFigmaFlexChild = (handle: SceneNode, parent: SceneNode, value: FlexChildLayoutConfig): void => {
  assertFigmaFlexChild(value);
  const container = figmaFlexContainer(parent);
  if (handle.parent !== parent) {
    throw new Unavailable('node.autoLayoutFlexChild', 'figma', `node "${handle.id}" is not a direct child of "${parent.id}"`);
  }
  if (container.layoutMode === FIGMA_FLEX_MODES.none.figma) {
    throw new Unavailable('node.autoLayoutFlexChild', 'figma', `parent "${parent.id}" has no flex layout`);
  }
  const requestsHug = value.sizingAlongPrimary === 'hug' || value.sizingAlongCross === 'hug';
  const canHug =
    handle.type === 'TEXT' ||
    ('layoutMode' in handle && handle.layoutMode !== FIGMA_FLEX_MODES.none.figma);
  if (requestsHug && !canHug) {
    throw new Unavailable(
      'node.autoLayoutFlexChild',
      'figma',
      `HUG sizing requires a text node or an auto-layout frame; got "${handle.type}"`,
    );
  }
  const child = figmaFlexChild(handle);
  const primary = neutralFlexSizingToFigma(value.sizingAlongPrimary);
  const cross = neutralFlexSizingToFigma(value.sizingAlongCross);
  if (container.layoutMode === FIGMA_FLEX_MODES.horizontal.figma) {
    child.layoutSizingHorizontal = primary;
    child.layoutSizingVertical = cross;
  } else {
    child.layoutSizingHorizontal = cross;
    child.layoutSizingVertical = primary;
  }
  child.layoutPositioning = neutralFlexPositioningToFigma(value.isAbsolute);
  child.minWidth = value.minWidth ?? null;
  child.maxWidth = value.maxWidth ?? null;
  child.minHeight = value.minHeight ?? null;
  child.maxHeight = value.maxHeight ?? null;
};

/** Narrow a `BaseNode` to the read-only scalar surface {@link toSnapshot} reads (same single-`as` intersection shim as {@link writable}). */
const asReadable = (node: BaseNode): ReadableNode => node as BaseNode & ReadableNode;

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
  if (!Object.hasOwn(NODE_FACTORIES, kind)) {
    throw new Unavailable('node.create', 'figma', `unknown node kind: ${JSON.stringify(kind)}`);
  }
};

type ScalarValue = number | string | boolean;
type ScalarSetter = (node: WritableNode, value: ScalarValue) => void;

/**
 * Mappable scalar prop → its writer. The Map's keys are the SOLE source of
 * truth for "which scalars have a faithful figma mapping". `scalarSetter`
 * resolves a writer or throws, so the validate pass and the apply pass share the
 * exact same allowlist and error.
 *
 * A `Map` rather than the plain object it used to be, because `op.prop` is only
 * type-checked by `validateOps` and never checked for MEMBERSHIP — unlike
 * `create.nodeKind`, which is `Set`-gated. Indexing a plain object with an
 * arbitrary string walks `Object.prototype`, so `"toString"` resolved to a
 * `Function`, the `if (!setter)` guard passed, and that function was CALLED as
 * the setter: the write vanished, which is exactly the "instead of writing
 * garbage" outcome the throw below exists to prevent. A `Map` has no inherited
 * members to resolve to.
 */
const SCALAR_SETTERS: ReadonlyMap<string, ScalarSetter> = new Map(Object.entries({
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
} satisfies Record<string, ScalarSetter>));

/**
 * Resolve the writer for a scalar prop, or throw the honest degrade.
 *
 * `clipContent` is NOT in this registry — it is a frame-only, handle-dependent
 * write (Figma spells it `clipsContent`), routed by `setScalar` through
 * {@link setClipsContent} so its container guard fires at APPLY (not pre-flight).
 */
const scalarSetter = (prop: string): ScalarSetter => {
  const setter = SCALAR_SETTERS.get(prop);
  if (setter === undefined) {
    // characters (async setter) — no faithful converter yet, so degrade honestly
    // instead of writing garbage.
    if (prop === 'characters') {
      throw new Unavailable('text.setCharacters', 'figma', 'characters have no faithful figma scalar mapping yet');
    }
    // Preserve the adapter's typed security refusal for hostile prototype keys.
    // They enter through the generic set-scalar/node.transform route, but must
    // never be allowed to resolve through a dispatch object's prototype.
    if (Object.hasOwn(Object.prototype, prop)) {
      throw new Unavailable('node.transform', 'figma', `unsafe figma scalar "${prop}"`);
    }
    throw new Error(`unknown figma scalar "${prop}"`);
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
    throw new Unavailable('node.clipContent', 'figma', `clipsContent requires a frame; got "${handle.type}"`);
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

// A `Map`: `type` is `node.type` read off a live host document, so it is wider
// than this table's keys. Indexed on a plain object, `constructor` would resolve
// to `Object` and defeat the `=== undefined` guards at both call sites — the
// `Unavailable` would be skipped and the `Object` constructor returned AS a
// `ReadableNodeKind`. Unreachable today only because Figma's type words are
// upper case and collide with nothing, which is a fact about Figma rather than
// about this code.
const FIGMA_TYPE_TO_KIND: ReadonlyMap<string, ReadableNodeKind> = new Map(Object.entries({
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
  // The component system. Read AND created, so unlike the parametric shapes
  // above these are not read-only: `createComponent` / `combineAsVariants` /
  // `createInstance` are the three calls that make one, and they are the
  // adapter's three component members below.
  COMPONENT: 'component',
  COMPONENT_SET: 'componentSet',
  INSTANCE: 'instance',
}));

const figmaTypeToKind = (type: string): ReadableNodeKind => {
  const kind = FIGMA_TYPE_TO_KIND.get(type);
  if (kind === undefined) {
    throw new Error(`figma node type "${type}" is not a mappable neutral kind`);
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

// ---------------------------------------------------------------------------
// The PAGE read.
//
// Every field below comes off a read figma already performs elsewhere in this
// file — the same getters `hydrate` uses, plus the host→neutral converters the
// SDK already owns. Nothing here claims a capability the registry does not have.
//
// The never-silent rule governs the whole walk, and it has TWO granularities,
// which is the whole of the design here:
//
// - A value with no faithful neutral reading is left OUT of the snapshot and
//   NAMED in `unreadable`. The node still crosses, because a frame without its
//   blend mode is still that frame. Naming it is what stops the absence being
//   read as "this node has no fill" — the false statement the never-silent rule
//   is actually about.
// - A node that cannot be READ drops whole and is named in `dropped`, because
//   there is no trustworthy half of the answer to carry.
//
// The first granularity is not a relaxation. It was forced by `PASS_THROUGH`,
// figma's default blend mode on every frame and every group: a rule that dropped
// the node for it dropped every container in every real document, and everything
// inside it, and reported an empty page. That value is no longer refused at all
// (CRY-168 — it reads as `normal`, matching the `.fig` importer), and the
// granularity stands for the values that still are: a radial gradient fill, a
// `LINEAR_BURN` blend, a gradient-painted stroke.
// ---------------------------------------------------------------------------

/** Figma's per-node style surface, as far as the page read touches it. */
interface StyledNode {
  fills?: readonly Paint[] | typeof figma.mixed;
  strokes?: readonly Paint[];
  strokeWeight?: number | typeof figma.mixed;
  strokeAlign?: FigmaStrokeAlign;
  dashPattern?: readonly number[];
  effects?: readonly Effect[];
  blendMode?: BlendMode;
  cornerRadius?: number | typeof figma.mixed;
  topLeftRadius?: number;
  topRightRadius?: number;
  bottomRightRadius?: number;
  bottomLeftRadius?: number;
  characters?: string;
  isMask?: boolean;
  children?: readonly SceneNode[];
  /** Figma's own spelling of the clip toggle — a container-only property. */
  clipsContent?: boolean;
  constraints?: Constraints2D;
  layoutGrids?: readonly LayoutGrid[];
}

const asStyled = (node: BaseNode): StyledNode => node as BaseNode & StyledNode;

/**
 * The children a page read descends into — every node's, EXCEPT an instance's.
 *
 * An instance's sublayers are not content of their own: they are the main
 * component's content, rendered here. Reading them would report the same design
 * once per instance, and a tool that carried them somewhere else would be
 * copying a component's body into every place it is used — which is why figma
 * itself does not even raise change events for a sublayer updated because its
 * main component changed. The instance carries WHICH component it is of and the
 * property values that describe it, and that is the whole of it.
 *
 * `childrenIds` on the snapshot follows the same rule, so a caller walking the
 * ids it was given cannot reach a sublayer either.
 */
const childrenToRead = (node: BaseNode): readonly SceneNode[] | undefined =>
  node.type === 'INSTANCE' ? undefined : asStyled(node).children;

/**
 * Figma's per-corner radii, or its one uniform value.
 *
 * `figma.mixed` on `cornerRadius` means the four corners disagree, which is what
 * the neutral four-tuple is FOR — so it is read rather than refused.
 */
const readCornerRadius = (styled: StyledNode, mixed: typeof figma.mixed): CornerRadius | undefined => {
  if (styled.cornerRadius === undefined) return undefined;
  if (styled.cornerRadius !== mixed) return styled.cornerRadius;
  return [
    styled.topLeftRadius ?? 0,
    styled.topRightRadius ?? 0,
    styled.bottomRightRadius ?? 0,
    styled.bottomLeftRadius ?? 0,
  ];
};

/**
 * Figma's node-level stroke scalars folded onto each of its stroke paints.
 *
 * Figma has no per-stroke object: a node carries `strokes: Paint[]` plus ONE
 * shared weight / align / dash pattern. The neutral {@link Stroke} pairs a paint
 * with those scalars, so the read fans the node-level values out — the exact
 * inverse of the uniformity guard the write path enforces.
 */
const readStrokes = (styled: StyledNode, mixed: typeof figma.mixed): readonly Stroke[] | undefined => {
  if (styled.strokes === undefined) return undefined;
  const weight = styled.strokeWeight === undefined || styled.strokeWeight === mixed ? 1 : styled.strokeWeight;
  const dashPattern =
    styled.dashPattern !== undefined && styled.dashPattern.length > 0 ? [...styled.dashPattern] : undefined;
  return styled.strokes.map((paint) =>
    figmaConverter.strokeToNeutral({
      paint,
      weight,
      // figma's own default alignment, spelled by the shared vocabulary rather
      // than restated here.
      align: styled.strokeAlign ?? FIGMA_STROKE_ALIGNS.center.figma,
      ...(dashPattern === undefined ? {} : { dashPattern }),
    } as FigmaStroke),
  );
};

/**
 * A figma component-property key, reduced to the name a designer typed.
 *
 * figma keys a non-variant property `"Label#12:3"` — the name, then its stable
 * id. The id is meaningful only inside one figma file, so a reader handing it to
 * anyone else would be handing over a key nobody but figma can resolve. The NAME
 * is what both hosts can find the property by, and it is what the neutral read
 * model is keyed on. A variant property carries no suffix and passes through.
 */
const componentPropertyName = (key: string): string => {
  const hash = key.lastIndexOf('#');
  return hash === -1 ? key : key.slice(0, hash);
};

// A `Map`, for the same reason as {@link FIGMA_TYPE_TO_KIND}: `property.type`
// is read off a live host node.
const FIGMA_COMPONENT_PROPERTY_TYPE: ReadonlyMap<string, ComponentPropertyType> = new Map(Object.entries({
  BOOLEAN: 'boolean',
  TEXT: 'text',
  INSTANCE_SWAP: 'instanceSwap',
  VARIANT: 'variant',
}));

/**
 * What an instance OVERRIDES, keyed by name — never what it merely resolves to.
 *
 * This is the difference between a reader that carries a design system and one
 * that fans a single component edit out across every instance of it. figma's
 * `instance.componentProperties` reports the RESOLVED value of every property on
 * every instance, so changing one default on the component changes what all N
 * instances report — and a tool that carried that would write N edits nobody
 * made, turning every inherited value into an explicit override on the way. So
 * an entry equal to the component's own default is not reported: it is not
 * something this instance says, it is something its component says.
 *
 * VARIANT properties are excluded outright. Which variant an instance is, is
 * already carried by the main component it points at — that IS the specific
 * variant — and reporting it twice would be two sources for one fact, free to
 * disagree.
 *
 * A property whose type the neutral model has no word for is dropped rather than
 * carried under a guess: `'slot'` is figma-only and has no neutral reading, and
 * inventing one would put a value on the other host that means something else.
 */
const readComponentProperties = (
  node: InstanceNode,
  defaults: ComponentPropertyDefinitions | null,
): Record<string, ComponentPropertyValue> | undefined => {
  const raw = node.componentProperties;
  if (raw === undefined || raw === null) return undefined;
  // Collected as pairs and built in one call: the keys are figma's own property
  // names off a live node, so a property named `__proto__` would set the
  // accumulator's PROTOTYPE rather than becoming a member — the value would then
  // be missing from what the plugin reads back, silently. `fromEntries` defines
  // each member instead of assigning it.
  const out: [string, ComponentPropertyValue][] = [];
  for (const [key, property] of Object.entries(raw)) {
    const type = FIGMA_COMPONENT_PROPERTY_TYPE.get(property.type);
    if (type === undefined || type === 'variant') continue;
    if (defaults?.[key]?.defaultValue === property.value) continue;
    out.push([componentPropertyName(key), { type, value: property.value }]);
  }
  return Object.fromEntries(out);
};

/**
 * The property definitions a main component carries.
 *
 * On a set they live on the SET and not on the variant, because a set's variants
 * share one definition list — so a variant's own list is empty, and reading it
 * there would make every inherited value look like an override.
 */
const definitionsOf = (component: ComponentNode | null): ComponentPropertyDefinitions | null => {
  if (component === null) return null;
  const parent = component.parent;
  if (parent !== null && parent.type === 'COMPONENT_SET') return parent.componentPropertyDefinitions;
  return component.componentPropertyDefinitions;
};

/**
 * The neutral flex mode a node's own layout is in, or `null` when it has none.
 *
 * Used to read a CHILD's auto-layout config, which is stated along the primary
 * and cross axes and is therefore unreadable without knowing which physical axis
 * each of those is. A parent that cannot hold a layout at all answers `null`, so
 * a child of an ordinary frame reports no flex-child config rather than a wrong
 * one.
 */
const flexModeOf = (node: BaseNode | null): 'horizontal' | 'vertical' | null => {
  if (node === null || !('layoutMode' in node)) return null;
  const mode = readFigmaFlexMode(String(node.layoutMode));
  return mode === 'horizontal' || mode === 'vertical' ? mode : null;
};

/**
 * Is this the SDK saying a value has no neutral reading, or did the read fail?
 *
 * The distinction decides whether a refusal costs one property or one element,
 * so it is drawn by TYPE rather than by where the throw came from. `Unavailable`
 * and `Unimplemented` are the SDK's own typed statements about a capability —
 * "figma blend mode LINEAR_BURN has no neutral reading", "cannot read figma paint
 * type GRADIENT_ANGULAR". Each is a complete fact about ONE value, and everything
 * else about the node is still true.
 *
 * Anything else — a host getter that threw, a promise that rejected — says
 * nothing about which part of the read is trustworthy, so it is not treated as a
 * property refusal and the node drops.
 */
const isCapabilityRefusal = (cause: unknown): cause is Unavailable | Unimplemented =>
  cause instanceof Unavailable || cause instanceof Unimplemented;

/** One node's page read, or the reason it cannot be one. */
const toPageNode = async (
  node: SceneNode,
  parentId: NodeId | null,
  index: number,
  mixed: typeof figma.mixed,
  parentFlexMode: 'horizontal' | 'vertical' | null,
): Promise<{ readonly node: PageNodeSnapshot } | { readonly dropped: DroppedNode }> => {
  const id = nodeId(node.id);
  if (!FIGMA_TYPE_TO_KIND.has(node.type)) {
    return {
      dropped: {
        id,
        hostKind: node.type,
        name: node.name,
        reason: 'UnsupportedNodeKind',
        detail: `figma node type "${node.type}" is not a mappable neutral kind`,
      },
    };
  }

  const styled = asStyled(node);
  const unreadable: UnreadableValue[] = [];
  /**
   * Read one value, or record why the neutral model has no reading of it.
   *
   * ONE mechanism for every per-property converter — paints, strokes, effects,
   * corner radius, blend mode — rather than a special case at whichever call
   * happens to be refusing today. A converter that starts refusing tomorrow gets
   * this behaviour by being read through here, which is the only way it is read.
   */
  const readable = <T>(property: keyof PageNodeSnapshot, read: () => T): T | undefined => {
    try {
      return read();
    } catch (cause) {
      // A read that failed for a reason nothing here understands is the NODE
      // failing, and it must still reach the node-level catch below.
      if (!isCapabilityRefusal(cause)) throw cause;
      unreadable.push({ property, detail: cause.message });
      return undefined;
    }
  };

  try {
    const fills = readable('fills', () => {
      // Mixed fills mean the value varies across text ranges. There is no one
      // neutral paint set for that, and picking one would be a guess.
      if (styled.fills === mixed) {
        throw new Unavailable('node.solidFill', 'figma', 'fills vary across this node');
      }
      return styled.fills?.map((paint) => figmaConverter.paintToNeutral(paint));
    });
    const strokes = readable('strokes', () => readStrokes(styled, mixed));
    const cornerRadius = readable('cornerRadius', () => readCornerRadius(styled, mixed));
    const effects = readable('effects', () => styled.effects?.map((effect) => figmaConverter.effectToNeutral(effect)));
    const blendMode = readable('blendMode', () =>
      styled.blendMode === undefined ? undefined : figmaBlendModeToNeutral(styled.blendMode),
    );

    // The five the registry has always declared available and no read carried.
    // The FOUR that can refuse go through `readable`, so a value with no neutral
    // reading costs that one value and is NAMED — never the element it is on. A
    // clip toggle is a boolean figma either has or does not, with nothing to
    // convert and so nothing to refuse.
    const clipContent = styled.clipsContent;
    const constraints = readable('constraints', () =>
      styled.constraints === undefined
        ? undefined
        : {
            horizontal: figmaConstraintToNeutral(styled.constraints.horizontal),
            vertical: figmaConstraintToNeutral(styled.constraints.vertical),
          },
    );
    const layoutGrids = readable('layoutGrids', () =>
      styled.layoutGrids === undefined ? undefined : figmaLayoutGridsToNeutral(styled.layoutGrids),
    );
    // An INSTANCE reports no layout of its own: its auto layout is its main
    // component's, restated here by figma, and the write side refuses an
    // instance outright. Reporting it would carry the component's fact under the
    // instance's name and then fail to write it back on every pass.
    const flexLayout = readable('flexLayout', () =>
      !('layoutMode' in node) || node.type === 'INSTANCE'
        ? undefined
        : figmaFlexLayoutToNeutral(node as SceneNode & FigmaFlexContainerProps),
    );
    const flexChild = readable('flexChild', () =>
      parentFlexMode === null
        ? undefined
        : figmaFlexChildToNeutral(node as SceneNode & FigmaFlexChildProps, parentFlexMode),
    );

    // The component system, read only where it exists. `variantProperties` is
    // figma's own name→value map, which is already the neutral keying; the
    // typed properties need their `#id` suffix taken off (see above).
    //
    // The main component is asked for ASYNCHRONOUSLY on purpose: the
    // synchronous `instance.mainComponent` getter is unavailable to a plugin
    // with dynamic-page access, which is the access mode a reader that watches
    // one page while the user looks at another has to run under.
    const variantProperties =
      node.type === 'COMPONENT' && node.variantProperties !== null ? node.variantProperties : undefined;
    const mainComponent =
      node.type === 'INSTANCE' ? ((await node.getMainComponentAsync()) ?? null) : undefined;
    const componentProperties =
      node.type === 'INSTANCE' ? readComponentProperties(node, definitionsOf(mainComponent ?? null)) : undefined;

    return {
      node: {
        ...toSnapshot(id, node),
        parentId,
        index,
        childrenIds: (childrenToRead(node) ?? []).map((child) => nodeId(child.id)),
        ...(fills === undefined ? {} : { fills }),
        ...(strokes === undefined ? {} : { strokes }),
        ...(cornerRadius === undefined ? {} : { cornerRadius }),
        ...(effects === undefined ? {} : { effects }),
        ...(blendMode === undefined ? {} : { blendMode }),
        ...(styled.characters === undefined ? {} : { characters: styled.characters }),
        ...(clipContent === undefined ? {} : { clipContent }),
        ...(constraints === undefined ? {} : { constraints }),
        ...(layoutGrids === undefined ? {} : { layoutGrids }),
        // `flexLayout` is `T | null`: `null` is the answer "this node CAN hold
        // one and has none", which is the fact the far side needs in order to
        // take a layout away again. Only `undefined` — the node has no such
        // notion, or the read refused — leaves the field out.
        ...(flexLayout === undefined ? {} : { flexLayout }),
        // `flexChild` has no such `null`. A child whose parent has no layout has
        // not LOST anything a person did to it, so there is nothing to carry and
        // the field is simply absent.
        ...(flexChild === undefined || flexChild === null ? {} : { flexChild }),
        // Reported ALWAYS when the host has the notion, not only when true: a
        // caller has to be able to tell "not a mask" from "this reader does not
        // know about masks".
        ...(styled.isMask === undefined ? {} : { isMask: styled.isMask }),
        ...(variantProperties === undefined ? {} : { variantProperties }),
        ...(componentProperties === undefined ? {} : { componentProperties }),
        ...(mainComponent === undefined
          ? {}
          : { mainComponentId: mainComponent === null ? null : nodeId(mainComponent.id) }),
        // Absent when nothing was refused, so the ordinary node carries no extra
        // shape — and present, always, the moment one was.
        ...(unreadable.length === 0 ? {} : { unreadable }),
      },
    };
  } catch (cause) {
    return {
      dropped: {
        id,
        hostKind: node.type,
        name: node.name,
        reason: 'UnreadableProperty',
        detail: cause instanceof Error ? cause.message : String(cause),
      },
    };
  }
};

/**
 * Every node beneath a dropped container, NAMED rather than forgotten.
 *
 * A dropped container's children cannot be carried — there is nothing on the
 * other side to hold them — but they must not vanish either. A real page is
 * full of groups, and a group has no neutral kind, so a walk that returned at
 * the container would silently omit most of the document. Reporting them as
 * dropped is the difference between "we cannot carry these" and a smaller page
 * than the one in front of the user.
 */
const dropSubtree = (children: readonly SceneNode[], into: DroppedNode[], detail: string): void => {
  for (const child of children) {
    into.push({ id: nodeId(child.id), hostKind: child.type, name: child.name, reason: 'UnsupportedAncestor', detail });
    const grandchildren = asStyled(child).children;
    if (grandchildren !== undefined) dropSubtree(grandchildren, into, detail);
  }
};

/**
 * The page tree, parents before children.
 *
 * A dropped container takes its subtree with it — reporting a child parented to
 * a node the caller never received would describe a document that does not
 * exist — but the subtree is named on the way out.
 */
const walkPage = async (
  children: readonly SceneNode[],
  parentId: NodeId | null,
  nodes: PageNodeSnapshot[],
  dropped: DroppedNode[],
  mixed: typeof figma.mixed,
  parentFlexMode: 'horizontal' | 'vertical' | null,
): Promise<void> => {
  for (const [index, child] of children.entries()) {
    const read = await toPageNode(child, parentId, index, mixed, parentFlexMode);
    const grandchildren = childrenToRead(child);
    if ('dropped' in read) {
      dropped.push(read.dropped);
      if (grandchildren !== undefined) {
        dropSubtree(grandchildren, dropped, `its container "${child.name}" (${child.type}) could not be carried`);
      }
      continue;
    }
    nodes.push(read.node);
    if (grandchildren !== undefined) {
      await walkPage(grandchildren, nodeId(child.id), nodes, dropped, mixed, flexModeOf(child));
    }
  }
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
export function figmaAdapter(figma: PluginAPI): HostAdapter<SceneNode, VariableCollection, Variable> {
  let tmp = 0;
  const pendingText = new Map<SceneNode, string>();
  return {
    host: 'figma',
    capabilities: figmaCapabilities(),
    pluginData: {
      setPrivate: (handle, key, value) => handle.setPluginData(key, value),
      setShared: (handle, namespace, key, value) => handle.setSharedPluginData(namespace, key, value),
      assertPrivate: (key, value) => {
        if (!figma.pluginId)
          throw new Unavailable('pluginData.set', 'figma', 'private plugin data requires an installed plugin identity');
        assertValidPluginData(
          validatePrivatePluginDataEntry({
            pluginId: figma.pluginId,
            key,
            value,
          }),
        );
      },
      assertShared: (namespace, key, value) => {
        assertValidPluginData(validateSharedPluginDataEntry({ namespace, key, value }));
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
        if (saved.kind === 'set-private-plugin-data') handle.setPluginData(saved.key, saved.value);
        else handle.setSharedPluginData(saved.namespace, saved.key, saved.value);
      },
    },
    variables: {
      createSet: (name) => figma.variables.createVariableCollection(name),
      createVariable: (set, name, value) => {
        const variable = figma.variables.createVariable(name, set, value.type === 'number' ? 'FLOAT' : 'COLOR');
        const hostValue: VariableValue = value.type === 'number'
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
    placeNode: (handle, parent, index) => placeFigmaNode(handle, parent, index, figma),
    createComponent: () => {
      const node = figma.createComponent();
      figma.currentPage.appendChild(node);
      return node;
    },
    createComponentSet: (variants, parent, index) => {
      // Every member has to BE a component. figma throws on anything else, and
      // saying so here names the node the caller got wrong rather than leaving
      // the host's message to explain a neutral operation.
      const wrong = variants.find((variant) => variant.type !== 'COMPONENT');
      if (wrong !== undefined) {
        throw new Unavailable(
          'node.create.componentSet',
          'figma',
          `a component set combines components; got "${wrong.type}"`,
        );
      }
      return figma.combineAsVariants(
        variants as readonly ComponentNode[],
        asChildrenParent(parent, figma),
        index,
      );
    },
    createInstance: (component) => {
      if (component.type !== 'COMPONENT') {
        throw new Unavailable(
          'node.create.instance',
          'figma',
          `an instance is made from a component; got "${component.type}"`,
        );
      }
      const node = component.createInstance();
      figma.currentPage.appendChild(node);
      return node;
    },
    groupNodes: (handles, parent, index) => figma.group(handles, asChildrenParent(parent, figma), index),
    ungroup: (handle) => {
      if (handle.type !== 'GROUP') {
        throw new Unavailable('node.ungroup', 'figma', `ungroup requires a group; got "${handle.type}"`);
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
      writable(handle).fills = paints.map((p) => figmaConverter.paintToHost(p).value);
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
      // The shared vocabulary's spelling for the neutral `butt` cap, which is
      // also figma's own reset value.
      node.strokeCap = first.cap ?? FIGMA_STROKE_CAPS.butt.figma;
      return degrades;
    },
    setEffects: (handle, effects) => {
      // figma's `BlendMixin.effects` is the native effect array; the four neutral
      // kinds map 1:1 to figma's four (effectToHost is lossless — no soft degrades).
      writable(handle).effects = effects.map((e) => figmaConverter.effectToHost(e).value);
      return [];
    },
    setText: (handle, characters) => {
      writableText(handle);
      pendingText.set(handle, characters);
      return [{
        field: 'textStructure',
        from: 'styled text ranges',
        to: 'plain text replacement',
        reason: 'Figma resets character-range styles when characters are replaced',
      }];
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
    // figma can make all three. Whether the nodes HANDED to a set are actually
    // components, and whether the node an instance is made from is one, are
    // live-handle facts — they are rejected at apply, with a typed Unavailable
    // naming the type that arrived, exactly as `ungroup` does.
    assertComponent: () => {},
    assertComponentSet: (_count, _index) => {},
    assertInstance: () => {},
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
    assertFlexLayout: (value) => {
      // Removing a layout has nothing to reject: figma's own `NONE` is the
      // target, and whether the HANDLE is a container is a live-node fact the
      // apply pass answers.
      if (value === null) return;
      neutralFlexPrimaryAlignToFigma(value.primaryAxisAlign);
    },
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
      if (op.kind === 'set-scalar' && op.prop === 'clipContent' && !('clipsContent' in handle)) {
        throw new Unavailable('node.clipContent', 'figma', `clipsContent requires a frame; got "${handle.type}"`);
      }
      if (op.kind === 'set-layout-grids' && !('layoutGrids' in handle)) {
        throw new Unavailable('node.autoLayoutGrid', 'figma', `layout grids require a frame; got "${handle.type}"`);
      }
      if (op.kind === 'set-component-property' && !('setProperties' in handle)) {
        throw new Unavailable('node.componentProperties', 'figma', `setProperties requires an instance node; got "${handle.type}"`);
      }
      if (op.kind === 'set-text' && handle.type !== 'TEXT') {
        throw new Unavailable('text.setCharacters', 'figma', `characters require a text node; got "${handle.type}"`);
      }
      if (op.kind === 'set-image-properties') figmaImagePaintIndex(handle);
      if (op.kind === 'set-flex-layout') figmaFlexContainer(handle);
      if (op.kind === 'ungroup' && handle.type !== 'GROUP') {
        throw new Unavailable('node.ungroup', 'figma', `ungroup requires a group; got "${handle.type}"`);
      }
      if (op.kind === 'create-instance' && handle.type !== 'COMPONENT') {
        throw new Unavailable(
          'node.create.instance',
          'figma',
          `an instance is made from a component; got "${handle.type}"`,
        );
      }
    },
    checkpoint: checkpointFigmaNode,
    restore: restoreFigmaNode,

    resolveExisting: async (id) => {
      const node = await figma.getNodeByIdAsync(String(id));
      return node ? (node as SceneNode) : null;
    },
    // figma is an IMMEDIATE host: `createNode` hands back a node that already
    // exists, so its id is available the moment the commit lands.
    identify: (handle) => nodeId(handle.id),
    hydrate: async (ids) => {
      const out = new Map<NodeId, NodeSnapshot>();
      for (const id of ids) {
        const node = await figma.getNodeByIdAsync(String(id));
        if (node) out.set(id, toSnapshot(id, node));
      }
      return out;
    },
    selection: async () => figma.currentPage.selection.map((n) => nodeId(n.id)),
    getPageSnapshot: async (pageId) => {
      // A named page rather than the current one when the caller asks: a tool
      // watching one page has to keep reading THAT page after the user
      // navigates away, and re-reading whatever happens to be open would
      // silently start describing a different document.
      const page = pageId === undefined ? figma.currentPage : await figma.getNodeByIdAsync(pageId);
      if (page === null || page.type !== 'PAGE') {
        throw new Unavailable('node.children', 'figma', `no page with id "${String(pageId)}"`);
      }
      if (pageId !== undefined) await page.loadAsync();
      const nodes: PageNodeSnapshot[] = [];
      const dropped: DroppedNode[] = [];
      // A real page is full of node types the neutral model has no kind for, so
      // an unmappable child is NAMED rather than throwing the whole page read
      // away — the caller decides what to say about it.
      // A PAGE holds no auto layout, so its direct children have no flex-child
      // config to read. `flexModeOf` says the same thing about any node without
      // a `layoutMode`; naming the page explicitly saves a cast.
      await walkPage(page.children, null, nodes, dropped, figma.mixed, null);
      return { pageId: page.id, name: page.name, nodes, dropped };
    },
    getPageNodes: async (ids) => {
      const nodes: PageNodeSnapshot[] = [];
      const dropped: DroppedNode[] = [];
      for (const id of ids) {
        const node = await figma.getNodeByIdAsync(String(id));
        // Gone is an ANSWER to an id list, not an error — the caller asked
        // whether these nodes are still there.
        if (node === null || !('parent' in node)) continue;
        const scene = node as SceneNode;
        const parent = scene.parent;
        const siblings = parent === null ? [] : parent.children;
        const read = await toPageNode(
          scene,
          parent === null || parent.type === 'PAGE' ? null : nodeId(parent.id),
          siblings.indexOf(scene),
          figma.mixed,
          flexModeOf(parent),
        );
        if ('dropped' in read) dropped.push(read.dropped);
        else nodes.push(read.node);
      }
      return { nodes, dropped };
    },
    newId: () => nodeId(`figma-tmp-${++tmp}`),
    flush: async () => {
      const writes = [...pendingText];
      pendingText.clear();
      for (const [handle, characters] of writes) {
        const text = writableText(handle);
        const fonts = text.characters.length > 0
          ? text.getRangeAllFontNames(0, text.characters.length)
          : text.fontName === figma.mixed
            ? []
            : [text.fontName];
        const unique = new Map(fonts.map((font) => [`${font.family}\u0000${font.style}`, font]));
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
function convertFigmaStrokes(strokes: Stroke[]): { figmaStrokes: FigmaStroke[]; degrades: DegradeDetail[];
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
function sameDashPattern(a: number[] | undefined, b: number[] | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Two figma per-side weight sets are equal when both absent, or all four sides match. */
function samePerSide(a: FigmaStroke['perSideWeight'], b: FigmaStroke['perSideWeight']): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left;
}

/**
 * Reject a multi-stroke set whose paints disagree on ANY node-level scalar figma
 * shares (weight / align / dashPattern / cap / per-side weights) — see
 * {@link convertFigmaStrokes}. figma shares ONE per-side weight set (IndividualStrokes)
 * across all paints too, so members that disagree on it can't map faithfully. A
 * single stroke (or none) can never diverge, so it always passes.
 */
function assertUniformFigmaStrokeScalars(figmaStrokes: readonly FigmaStroke[]): void {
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
        'node.solidStroke',
        'figma',
        'figma shares one node-level strokeWeight/strokeAlign/dashPattern/strokeCap/per-side weight set across all paints; the strokes disagree on a scalar',
      );
    }
  }
}

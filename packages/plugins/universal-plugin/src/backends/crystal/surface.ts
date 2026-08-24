/**
 * crystal's own paint / fill / stroke shapes, defined STRUCTURALLY here.
 *
 * crystal is our own design tool, but the SDK stays NEUTRAL: these mirror
 * `@repo/paint`'s runtime shapes by structure ONLY — there is deliberately NO
 * `@repo/*` import, so the SDK never takes a dependency on the host engine. A
 * value produced against these interfaces is assignable to the real engine
 * types at the host boundary because the fields line up 1:1.
 *
 * The same NEUTRAL rule holds for `CrystalSurface` / `CrystalHandle` below: they
 * mirror the shape of crystal's real async write surface
 * (`@repo/workspace`'s `WorkspaceActions`, each returning an `OperationResult`)
 * by STRUCTURE, so the host injects its concrete surface and the SDK never
 * imports it.
 */
import type { ReadableNodeKind } from '../../ir/operation';
import type { ComponentPropertyType } from '../../ir/read';
import type { BlendMode } from '../../blendMode';
import type { ImageAdjustments, ImageCropTransform } from '../../image';
import type { NeutralVariableValue } from '../../variable';

// crystal's per-fill/stroke/effect blend adds the two render-core-only modes on
// top of the neutral 16 — `linear-dodge` (native Skia `Plus`) and `linear-burn`
// (a custom SkSL blender). They are crystal-SPECIFIC: the neutral cross-host set
// stays the 16 CSS modes, and a node-LEVEL blend still degrades an out-of-16
// value at `assertNeutralBlendMode` (adapter). This mirrors the engine's
// `Fill`/`Stroke`/`Effect.blendMode` union so a crystal value assigns 1:1 at the
// host boundary.
export type CrystalBlendMode = BlendMode | 'linear-dodge' | 'linear-burn';

/** Straight (non-premultiplied) RGBA, every channel normalized to 0..1. */
export interface CrystalRGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** One gradient color-stop: a position in 0..1 and its RGBA color. */
export interface CrystalColorStop {
  position: number;
  color: CrystalRGBA;
}

/** How a crystal image paint fits its node's box — mirrors `@repo/paint`'s `ImageScaleMode` 1:1. */
export type CrystalImageScaleMode = 'fill' | 'fit' | 'crop' | 'tile';

/**
 * A crystal paint — mirrors `@repo/paint`'s `Paint` union by STRUCTURE (every
 * concrete kind, so an engine `Paint` is assignable straight across at the host
 * boundary). crystal is ANGLE-BASED for linear gradients (a CSS-style degrees
 * value, no matrix / endpoint pair), which is why the crystal converter is the
 * simplest of the three (~1:1).
 *
 * The NEUTRAL SDK paint (`../../paint`) is solid / linear / radial / image, so
 * angular and diamond have NO neutral representation — reading one
 * degrades HONESTLY (`convertPaintToNeutral` throws a typed `Unavailable`), never
 * a silent drop. They live in this crystal-native union anyway so an engine `Paint`
 * carrying them is faithfully typed here (not force-narrowed via a cast).
 */
export type CrystalPaint =
  | { type: 'solid'; color: CrystalRGBA }
  | { type: 'linear-gradient'; angle: number; stops: CrystalColorStop[]; transform?: CrystalGradientTransform;
    }
  | {
      type: 'radial-gradient';
      center: { x: number; y: number };
      radius: { x: number; y: number };
      stops: CrystalColorStop[];
      transform?: CrystalGradientTransform;
    }
  | {
      type: 'angular-gradient';
      center: { x: number; y: number };
      angle: number;
      stops: CrystalColorStop[];
      transform?: CrystalGradientTransform;
    }
  | {
      type: 'diamond-gradient';
      center: { x: number; y: number };
      radius: { x: number; y: number };
      stops: CrystalColorStop[];
      transform?: CrystalGradientTransform;
    }
  | {
      type: 'image';
      imageHash: string;
      scaleMode: CrystalImageScaleMode;
      adjustments?: ImageAdjustments;
      cropTransform?: ImageCropTransform;
      tileScale?: number;
    };

/** crystal's 2×3 row-major gradient transform (box → gradient-unit space), 1:1 with the engine's `GradientTransform`. */
export type CrystalGradientTransform = [number, number, number, number, number, number];

/**
 * A crystal fill wrapper: a paint plus its display flags. Mirrors `@repo/paint`'s
 * `Fill` by STRUCTURE — the optional `blendMode` / `referenceId` are the same
 * lazy handles the engine carries, so an engine `Fill` is assignable straight
 * across (they don't cross into the neutral IR — `toNeutralFill` reads only the
 * paint + opacity).
 */
export interface CrystalFill {
  paint: CrystalPaint;
  opacity: number;
  visible: boolean;
  /** Per-fill compositing mode (mirrors the engine's `Fill.blendMode`; a crystal `BlendMode` string). */
  blendMode?: CrystalBlendMode;
  /** Lazy external-reference handle (mirrors the engine's `Fill.referenceId`) — variable binding / animation / override. */
  referenceId?: string;
}

/** A crystal stroke: a paint plus width, alignment, and display flags. Mirrors `@repo/paint`'s `Stroke` by structure. */
export interface CrystalStroke {
  paint: CrystalPaint;
  /** The uniform / effective width. When {@link perSideWidth} is present, the host uses the per-side values and this is the effective fallback scalar. */
  width: number;
  /**
   * Native per-side stroke widths (independent top/right/bottom/left). Mirrors the
   * engine's per-side `StrokeWeight` (`{ kind: 'per-side', values }`) by structure —
   * absent = a uniform weight (`{ kind: 'uniform' }`). The host maps `{ width, perSideWidth? }`
   * onto the engine's `StrokeWeight` union at the boundary.
   */
  perSideWidth?: { top: number; right: number; bottom: number; left: number };
  position: 'inside' | 'outside' | 'center';
  opacity: number;
  visible: boolean;
  /** Native per-stroke dash (mirrors the engine's Stroke): pattern + cap + phase offset. */
  dashPattern?: number[];
  dashCap?: 'butt' | 'round' | 'square';
  dashOffset?: number;
  /** Per-stroke compositing mode (mirrors the engine's `Stroke.blendMode`). */
  blendMode?: CrystalBlendMode;
  /** Lazy external-reference handle (mirrors the engine's `Stroke.referenceId`). */
  referenceId?: string;
}

/** A crystal corner radius — uniform, or a per-corner bag (mirrors the engine's `CornerRadiusComponent`). */
export type CrystalCornerRadius =
  | { radius: number }
  | { topLeft: number; topRight: number; bottomRight: number; bottomLeft: number;
    };

/**
 * A crystal layer effect — mirrors `@repo/paint`'s `Effect` by structure. `color` /
 * `offset` / `spread` are shadow-only; `blur` / `backgroundBlur` carry just `radius`.
 */
export interface CrystalEffect {
  type: 'dropShadow' | 'innerShadow' | 'blur' | 'backgroundBlur';
  visible: boolean;
  color?: CrystalRGBA;
  offset?: { x: number; y: number };
  radius: number;
  spread?: number;
  /** Per-effect compositing mode (mirrors the engine's `Effect.blendMode`; shadow types honor it). */
  blendMode?: CrystalBlendMode;
  /** Lazy external-reference handle (mirrors the engine's `Effect.referenceId`). */
  referenceId?: string;
}

// ---------------------------------------------------------------------------
// The injected async write surface + the buffered handle (Task 3).
//
// crystal is an ASYNC-COMMAND host: unlike figma/penpot (live-handle mutation),
// every write is an awaited command returning an `OperationResult`. The adapter
// therefore BUFFERS mutations into a `CrystalHandle` during the engine's sync
// apply pass and translates the buffered stream into awaited `surface.*` calls
// in `flush`. These interfaces mirror `@repo/workspace`'s `WorkspaceActions`
// STRUCTURALLY — no `@repo/*` import.
// ---------------------------------------------------------------------------

/** crystal's operation-result envelope — mirrors `OperationResult<T>` by structure. */
export interface CrystalOpResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string };
}

/**
 * The narrow async command surface the crystal host injects. Mirrors the subset of
 * `WorkspaceActions` this adapter needs — a new node is ONE `insertNode` carrying
 * the full component bag; edits to an existing node use the canonical node,
 * component, collection, hierarchy, and text commands. Reads (`getNodeSnapshot`
 * / `getSelection`) are synchronous snapshots.
 */
export interface CrystalSurface {
  readonly pluginId?: string;
  setPrivatePluginData(input: { targetId: string; key: string; value: string }): Promise<CrystalOpResult>;
  setSharedPluginData(input: {
    targetId: string;
    namespace: string;
    key: string;
    value: string;
  }): Promise<CrystalOpResult>;
  createVariableSet(input: { name: string }): Promise<CrystalOpResult<{ setId: string }>>;
  createVariable(input: {
    setId: string;
    name: string;
    value: NeutralVariableValue;
  }): Promise<CrystalOpResult<{ variableId: string }>>;
  insertNode(input: {
    parentId: string | null;
    // `name` is a node-LEVEL field on crystal's real `InsertNodeInput.node`
    // (`Omit<Partial<BaseNode>, 'components'> & { type; components? }` carries a
    // top-level `name`), so a created node can be named in the same command — it
    // is NOT a component patch.
    node: {
      type: ReadableNodeKind;
      name?: string;
      components?: Record<string, unknown>;
    };
    index?: number;
  }): Promise<CrystalOpResult<{ nodeId: string }>>;
  updateComponent(input: { nodeId: string; key: string; patch: Record<string, unknown> }): Promise<CrystalOpResult>;
  moveNode(input: { nodeId: string; newParentId: string | null; index?: number }): Promise<CrystalOpResult>;
  updateNode(input: { nodeId: string; patch: { name?: string } }): Promise<CrystalOpResult>;
  groupNodes(input: {
    nodeIds: readonly string[];
    parentId: string | null;
    index?: number;
  }): Promise<CrystalOpResult<{ nodeId: string }>>;
  ungroupNodes(input: { nodeIds: readonly string[] }): Promise<CrystalOpResult<{ childIds: string[] }>>;
  replaceCollectionItems(input:
    | { nodeId: string; collection: 'fills'; items: readonly CrystalFill[] }
    | { nodeId: string; collection: 'strokes'; items: readonly CrystalStroke[] }
    | { nodeId: string; collection: 'effects'; items: readonly CrystalEffect[];
        }
  ): Promise<CrystalOpResult>;
  setTextContent(input: { nodeId: string; text: string }): Promise<CrystalOpResult>;
  /**
   * Set ONE resolved component/variant property on an instance node — mirrors
   * apps/web's `setInstanceProperty` surface op (writes `componentProperties.values[defId]`
   * and, when the def is a VARIANT axis, recomputes the active variant). A DEDICATED
   * method (NOT `updateComponent`) precisely because crystal's `updateComponent`
   * "component" is the ECS component bag (transform / appearance / …), whereas THIS
   * writes a DESIGN component property — see the note on {@link CrystalHandle.componentProperties}.
   */
  setInstanceProperty(input: { nodeId: string; defId: string; value: string | boolean }): Promise<CrystalOpResult>;
  /**
   * Turn nodes that already exist into a COMPONENT SET whose variants they are.
   *
   * Shaped like {@link groupNodes} because on crystal that is what a component set
   * is: a container made FROM nodes, not an empty thing to create and fill. It
   * is also why the neutral `create-component` has no command of its own here —
   * crystal has no component outside a set, so a component is materialized as an
   * ordinary node and BECOMES a variant when its set is made. A neutral stream
   * that never combines one is refused at flush rather than leaving a plain
   * frame that merely looks like a component.
   */
  createComponentSet(input: {
    nodeIds: readonly string[];
  }): Promise<CrystalOpResult<{ setId: string; variantIds: readonly string[] }>>;
  /**
   * Place an INSTANCE of one variant of a component set.
   *
   * `componentSetId` and not just the variant, because that is crystal's own
   * instance identity: an instance names the set it belongs to and which variant
   * of it is active.
   */
  createInstance(input: {
    componentSetId: string;
    variantId: string;
    position: { x: number; y: number };
  }): Promise<CrystalOpResult<{ instanceId: string }>>;
  removeNode(input: { nodeIds: readonly string[] }): Promise<CrystalOpResult>;
  getNodeSnapshot(id: string): {
    type: ReadableNodeKind;
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
    name: string;
    opacity: number;
    visible: boolean;
    locked: boolean;
  } | null;
  getSelection(): readonly string[];

  // --- RICH reads (async) — the substrate for reading plugins (R1). ---
  //
  // A `CrystalRichNode` is the scalar snapshot's SUPERSET, carrying the host fills /
  // strokes / corner / effects / blend / hierarchy assignable straight off a real
  // `BaseNode`. These are Promise-returning to mirror crystal's real async read
  // surface (`WorkspaceSurface.reads`), so the same adapter drives both the R1
  // stub and the R3 apps/web binding.
  getNodeRich(id: string): Promise<CrystalRichNode | null>;
  /** The whole page tree, one entry per node (parent-link + `childrenIds`). */
  findAll(): Promise<readonly CrystalRichNode[]>;
  getSelectionRich(): Promise<readonly CrystalRichNode[]>;
  getPageRoot(): Promise<CrystalRichNode | null>;
}

/**
 * A crystal node hydrated to its RICH readable shape — the host-side twin of the
 * neutral `RichNodeSnapshot`. Assignable straight off a real `BaseNode` (crystal
 * node types ARE the neutral kinds 1:1; fills/strokes/effects mirror `@repo/paint`;
 * hierarchy is parent-link + a `childrenIds` list). The adapter maps this into the
 * neutral snapshot via the host→neutral converters.
 */
export interface CrystalRichNode {
  id: string;
  type: ReadableNodeKind;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  name: string;
  opacity: number;
  visible: boolean;
  locked: boolean;
  fills: CrystalFill[];
  strokes: CrystalStroke[];
  cornerRadius?: CrystalCornerRadius;
  effects: CrystalEffect[];
  blendMode: string;
  parentId: string | null;
  childrenIds: readonly string[];
  characters?: string;
  renderedBounds?: { x: number; y: number; width: number; height: number };
  /**
   * Present ONLY on a variant / instance node — the resolved VARIANT-axis values,
   * keyed by the property's stable crystal key. The host (apps/web) resolves the
   * instance's active variant into its axis coordinates and hands them across here.
   */
  variantProperties?: Record<string, string>;
  /**
   * Present ONLY on an instance node — the typed component properties, keyed by
   * `def.id`. The host resolves each `componentProperties.values[defId]` against the
   * set's `componentPropertyDefs` to attach the def `type`, so the neutral snapshot
   * carries `{ type, value }` per entry.
   */
  componentProperties?: Record<string, { type: ComponentPropertyType; value: string | boolean }>;
}

/**
 * The buffered handle a crystal commit accumulates. Nothing is sent to `surface`
 * until `flush`:
 * - `refKind` — `'new'` (created in this stream, `realId` filled after flush's
 *   `insertNode`) vs `'existing'` (pre-hydrated external ref, `realId` from the
 *   start).
 * - `name` — the node-LEVEL name (NOT a component). Buffered here from a
 *   `set-scalar 'name'`; flush carries it through `insertNode` for a new node or
 *   the canonical `updateNode` command for an existing node.
 * - `components` — per-component patch bags keyed by component name
 *   (`transform` / `appearance` / `cornerRadius`), each a partial of that
 *   component's fields.
 * - `fills` / `strokes` / `effects` — buffered collection items (full crystal
 *   fill/stroke/effect objects).
 * - `componentProperties` — buffered DESIGN component-property writes (`defId → value`),
 *   drained by flush through `surface.setInstanceProperty`. NAMING-COLLISION NOTE:
 *   this is NOT the `components` bag above. `components` holds crystal's ECS COMPONENTS
 *   (the `transform` / `appearance` / `cornerRadius` data-carriers written via
 *   `updateComponent`); `componentProperties` holds DESIGN COMPONENT properties (the
 *   variant / boolean / text / instance-swap knobs of a component instance). Two
 *   unrelated meanings of the word "component" — kept in separate fields, drained by
 *   separate surface methods (`updateComponent` vs `setInstanceProperty`), so a future
 *   reader never conflates the ECS bag with the design-component property model.
 * - `removed` — a delete was requested for this handle.
 */
export interface CrystalHandle {
  refKind: 'new' | 'existing';
  realId?: string;
  nodeKind: ReadableNodeKind;
  name?: string;
  components: Record<string, Record<string, unknown>>;
  fills?: CrystalFill[];
  strokes?: CrystalStroke[];
  effects?: CrystalEffect[];
  placement?: { parent: CrystalHandle | null; index?: number };
  groupMembers?: readonly CrystalHandle[];
  /**
   * A handle made by the neutral `create-component`.
   *
   * crystal has no component that lives outside a set, so this materializes as an
   * ordinary node and is turned into a variant by the {@link componentVariants}
   * of some set in the SAME commit. `adoptedBy` is that set, filled when the set
   * handle is made; a component that reaches flush without one is refused, since
   * leaving a plain frame behind would be a component in name only.
   */
  componentElect?: true;
  adoptedBy?: CrystalHandle;
  /** The components this handle combines into a set. */
  componentVariants?: readonly CrystalHandle[];
  /** The component (variant) this handle is an instance OF. */
  instanceOf?: CrystalHandle;
  ungrouped?: boolean;
  characters?: string;
  componentProperties?: Record<string, string | boolean>;
  privatePluginData?: Map<string, string>;
  sharedPluginData?: Map<string, { namespace: string; key: string; value: string }>;
  removed?: boolean;
}

export interface CrystalVariableSetHandle {
  readonly name: string;
  realId?: string;
  removed?: boolean;
}

export interface CrystalVariableHandle {
  readonly set: CrystalVariableSetHandle;
  readonly name: string;
  readonly value: NeutralVariableValue;
  realId?: string;
}

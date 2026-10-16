import type * as Y from 'yjs';
import type {
  Fill,
  Stroke,
  Effect,
  BlendMode,
  RGBA,
  ImageAdjustments,
} from '@repo/paint';
import type { FlexItemLayout, FlexLayout } from '../layout/types';
import type { ExportResourceLimits } from '../export/ExportPlan';
import type { ColorModifier } from '../tokens/types';
import type { CornerValue } from '@repo/shared';
import type { RadialShapeComponent } from './radialShape';
import type {
  ComponentLayerId,
  InstanceOverridesComponent,
  VariantAxis,
  VariantAxisId,
} from '../scene/componentIdentity';

export type CornerRadius = CornerValue<number>;

export type NodeType =
  | 'frame'
  | 'group'
  | 'rect'
  | 'ellipse'
  | 'polygon'
  | 'star'
  | 'text'
  | 'line'
  | 'arrow'
  | 'image'
  | 'path'
  | 'slice'
  | 'section';

// --- Component interfaces ---

export interface TransformComponent {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  /** Deviation of the Y axis from perpendicular, in degrees. 0 = a rectangle.
   *
   *  Together with `width`/`height`/`rotation` this gives 4 degrees of freedom —
   *  as many as a general 2×2 matrix has — so the model expresses every affine
   *  transform. Convention: the X axis is `(cos θ, sin θ)` and the Y axis is
   *  `(cos(θ + 90° − skew), sin(θ + 90° − skew))`; both are UNIT vectors and the
   *  angle between them is `90° − skew`. `width`/`height` are therefore the SIDE
   *  LENGTHS of the parallelogram, not the pre-shear dimensions.
   *
   *  `rotation` and `skew` are independent and cannot be collapsed into one
   *  another: `rotation=45, skew=0` is a diamond whose corners are 90°, whereas
   *  `rotation=0, skew=45` is a parallelogram with 45°/135° corners.
   *
   *  Every stored value satisfies `isPersistableSkew`: `|skew|` strictly below
   *  `MAX_ABS_SKEW_DEG`, AND far enough from it that the matrix is still
   *  invertible. Both parse boundaries reject anything else — see that predicate
   *  for why the angle bound alone would not be enough, and why nothing is lost.
   *
   *  Build the matrix ONLY through `transformAffine` (or `nodeLocalAffine`,
   *  which is its node-shaped wrapper) — enforced repo-wide by the lint rule in
   *  `@repo/eslint-config/transform-guard`. */
  skew?: number;
  /** Reflection across the vertical axis. The vertical-flip operation is
   *  derivable (flipV = flipH ∘ rotation(180°)) and therefore not stored —
   *  see `@repo/engine/geometry`'s `flipTransform()`. */
  flipHorizontal?: boolean;
}

export interface AppearanceComponent {
  opacity: number;
  visible: boolean;
  locked: boolean;
  blendMode: BlendMode;
}

export interface FillComponent {
  fills: Fill[];
}

export interface StrokeComponent {
  strokes: Stroke[];
}

export interface CornerRadiusComponent {
  cornerRadius: CornerRadius;
}

export interface CornerSmoothingComponent {
  cornerSmoothing: number;
}

export interface ChildrenComponent {
  clipContent?: boolean;
  flexLayout?: FlexLayout | null;
}

/**
 * Per-axis pin/scale behaviour for a child when its (non-auto-layout) parent
 * frame resizes — the classic design-tool constraints model. Crystal-neutral
 * superset that BOTH the mainstream tool (`MIN|CENTER|MAX|STRETCH|SCALE`) and Penpot
 * (`left/right/leftright/center/scale`) map to losslessly.
 */
export type ConstraintValue = 'min' | 'max' | 'center' | 'stretch' | 'scale';

export interface ConstraintsComponent {
  horizontal: ConstraintValue;
  vertical: ConstraintValue;
}

/**
 * Column / row / uniform-grid overlay on a frame — a design aid (and future snap
 * target). Crystal-neutral superset that BOTH the mainstream tool
 * (`RowsColsLayoutGrid`/`GridLayoutGrid`) and Penpot (`GuideColumn`/`GuideRow`/
 * `GuideSquare`) map to losslessly.
 *
 * - `columns` → vertical bands on the x-axis; `rows` → horizontal bands on the
 *   y-axis; `grid` → a repeating square cell grid on BOTH axes.
 * - `count`/`size`/`gutter`/`margin`/`alignment` drive the columns/rows patterns;
 *   `grid` uses only `size` (the cell edge) and ignores the rest.
 */
export type LayoutGridPattern = 'columns' | 'rows' | 'grid';

/**
 * How fixed-size column/row bands are placed within the frame. `stretch`
 * distributes `count` bands across the available extent (size auto-computed);
 * `min`/`max`/`center` place `count` fixed-`size` bands packed against the
 * start / end / middle. Ignored for the `grid` pattern.
 */
export type LayoutGridAlignment = 'min' | 'max' | 'center' | 'stretch';

export interface LayoutGrid {
  pattern: LayoutGridPattern;
  visible: boolean;
  /** Band / cell color (usually a low-alpha red). */
  color: RGBA;
  /** Number of columns/rows; ignored for `grid`. */
  count: number;
  /** Band width (columns) / height (rows) / cell edge (grid); ignored when `alignment === 'stretch'`. */
  size: number;
  /** Gap between bands; ignored for `grid`. */
  gutter: number;
  /** Outer margin from the frame edges; ignored for `grid`. */
  margin: number;
  /** Placement of fixed-size bands; ignored for `grid`. */
  alignment: LayoutGridAlignment;
}

export interface LayoutGridComponent {
  grids: LayoutGrid[];
}

export interface TextComponent {
  // TODO: Add a canonical text-on-path capability only when path layout enters scope.
  // Container-level — applies to the whole bounding box, never per-range.
  //
  // autoResize:
  //   - 'fixed'        — width and height are fixed; text wraps; truncates per maxLines.
  //   - 'auto-height'  — width fixed, height grows with wrapped lines.
  //   - 'auto-width'   — single line; width grows with content; height fixed (label-style).
  //   - 'auto-both'    — both width and height grow with content; no wrap.
  autoResize: 'fixed' | 'auto-height' | 'auto-width' | 'auto-both';
  verticalAlign: 'top' | 'middle' | 'bottom';
  /**
   * Independent on/off switch for ellipsis behaviour. When 'ending', the
   * renderer appends an ellipsis to the last visible line when content
   * overflows.
   */
  textTruncation: 'none' | 'ending';
  /**
   * Maximum visible lines before truncation kicks in. Only applies when
   * `textTruncation === 'ending'`. Must be >= 1, or null (no cap).
   */
  maxLines: number | null;
  /**
   * Vertical glyph trim. 'cap-height' trims to cap-line / baseline so the
   * bounding box matches the typographic body of the text rather than the
   * font's full ascent + descent.
   */
  leadingTrim: 'none' | 'cap-height';
  /**
   * When true, quotation marks and certain punctuation may extend past the
   * text container's margins. Container-level — not per-range.
   */
  hangingPunctuation: boolean;
  /**
   * When true, list bullets / numbers may hang outside the textbox so list
   * content aligns with non-list paragraphs.
   */
  hangingList: boolean;

  // PM document — paragraphs, lists, text-runs with marks
  doc: Y.XmlFragment;
}

export interface PointsComponent {
  points: [number, number][];
}

export interface ArrowheadComponent {
  startArrowhead: 'none' | 'arrow' | 'circle';
  endArrowhead: 'none' | 'arrow' | 'circle';
}

/**
 * How the raster fits the node box.
 *   * `fill` / `contain` / `cover` — scale the whole image (stretch / letterbox
 *     / max-cover-clip).
 *   * `crop` — select a sub-region of the source via `cropTransform`.
 *   * `tile` — repeat the source across the box, scaled by `tileScale`.
 */
export type ImageFit = 'fill' | 'contain' | 'cover' | 'crop' | 'tile';

/**
 * Crop transform: a row-major 2×3 affine matrix `[a, b, tx, c, d, ty]` mapping
 * the node box's unit square into the source image's normalized (0..1) space.
 * Identity (`IDENTITY_CROP_TRANSFORM`) selects the full image. Mirrors the
 * mainstream tool's `imageTransform` (used under its CROP scale mode) so an
 * imported crop round-trips losslessly. Only meaningful when `fit === 'crop'`.
 */
export type ImageCropTransform = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
];

/** The identity 2×3 crop transform — selects the whole source image. */
export const IDENTITY_CROP_TRANSFORM: ImageCropTransform = [1, 0, 0, 0, 1, 0];

/** True when a crop transform is (within epsilon) the identity — full image. */
export function cropTransformIsIdentity(t: ImageCropTransform): boolean {
  const EPS = 1e-6;
  const [a, b, tx, c, d, ty] = t;
  return (
    Math.abs(a - 1) <= EPS &&
    Math.abs(b) <= EPS &&
    Math.abs(tx) <= EPS &&
    Math.abs(c) <= EPS &&
    Math.abs(d - 1) <= EPS &&
    Math.abs(ty) <= EPS
  );
}

export interface ImageComponent {
  src: string;
  fit: ImageFit;
  /**
   * Tone adjustments (7 floats, each `-1..1`). Absent = neutral (no tone
   * filter). Applied to every fit mode.
   */
  adjustments?: ImageAdjustments;
  /**
   * Crop sub-region (2×3 affine, normalized source space). Absent = full
   * image. Consumed when `fit === 'crop'`.
   */
  cropTransform?: ImageCropTransform;
  /** Tile repetition scale (`> 0`). Absent = 1. Consumed when `fit === 'tile'`. */
  tileScale?: number;
}

export interface EffectsComponent {
  effects: Effect[];
}

export type VertexType =
  | 'straight'
  | 'mirrored'
  | 'asymmetric'
  | 'disconnected';

export interface PathVertex {
  x: number;
  y: number;
  handleIn: { x: number; y: number } | null;
  handleOut: { x: number; y: number } | null;
  vertexType: VertexType;
}

export interface SubPath {
  vertices: PathVertex[];
  closed: boolean;
}

/**
 * SVG-style path fill rule. `'nonzero'` (the SVG default) fills a region
 * whenever the non-zero winding number is non-zero; `'evenodd'` flips on each
 * crossing, producing the classic "holes inside holes" behavior used by
 * compound paths in design tools.
 */
export type FillRule = 'nonzero' | 'evenodd';

export interface PathComponent {
  subPaths: SubPath[];
  fillRule: FillRule;
}

/**
 * A single export instruction: render this node to `format` at `scale`,
 * appending `suffix` to the filename. A vendor-neutral superset of the
 * mainstream tool's `ExportSettings` (`format` + `constraint {SCALE|WIDTH|HEIGHT, value}` +
 * `suffix` + `contentsOnly`) and Penpot's `Export` (`type` + `scale` +
 * `suffix`). Purely data — never rendered; consumed by the future export
 * panel + `exportAsync`.
 */
export interface ExportSetting {
  format: 'png' | 'jpg' | 'svg' | 'pdf';
  /** Output scale multiplier (1 = 1×). WIDTH/HEIGHT constraints normalize to 1. */
  scale: number;
  suffix: string;
  /** When true, export only the node's contents (exclude the node's own frame). */
  contentsOnly?: boolean;
  /**
   * Optional per-export resource ceilings (pixels / bytes / time). Absent → the
   * exporter applies its DEFAULT policy. Present → this overrides the default for
   * this instruction, so an export panel can raise/lower the ceilings per node.
   */
  limits?: ExportResourceLimits;
}

export interface ExportSettingsComponent {
  settings: ExportSetting[];
}

export interface ComponentSetComponent {
  defaultVariantId: string;
  variantAxes: VariantAxis[];
}

export interface ComponentVariantComponent {
  coordinates: Record<VariantAxisId, string>;
}

export interface ComponentLayerComponent {
  id: ComponentLayerId;
}

export interface InstanceComponent {
  componentSetId: string;
  variantId: string;
}

// --- Component properties ---

/** Typed properties that bind a child node's visibility, text content, or
 * nested-instance target to an instance value. Variant axes use the separate
 * explicit `ComponentSetComponent.variantAxes` model. */
export type ComponentPropertyType = 'boolean' | 'text' | 'instanceSwap';

export interface ComponentPropertyDef {
  /** Stable generated id — the identity of the def. NOT a name suffix; a rename
   *  edits `name` only and refs never re-key. */
  id: string;
  /** User-facing display name. Identity remains `id`. */
  name: string;
  type: ComponentPropertyType;
  /** boolean→boolean | text→string | instanceSwap→componentSetId */
  defaultValue: string | boolean;
  /** `'instanceSwap'` only — candidate componentSet ids, shown first. */
  preferredValues?: string[];
}

/** On the componentSet node (the frame carrying the `componentSet` flag). */
export interface ComponentPropertyDefsComponent {
  definitions: ComponentPropertyDef[]; // ordered; identity = def.id
}

/**
 * On a child node inside a component/variant subtree. Each field is a `def.id`
 * that binds this node's visibility / text content / nested-instance target to
 * a component property.
 */
export interface ComponentPropertyRefsComponent {
  visible?: string; // a 'boolean' def id → drives this node's visibility
  characters?: string; // a 'text' def id → drives this text node's content
  mainComponent?: string; // an 'instanceSwap' def id → drives this nested instance's target
}

/** On the instance node — resolved values for typed component-property defs. */
export interface ComponentPropertiesComponent {
  values: Record<string, string | boolean>; // def.id → value
}

// --- Value sources ---

export interface ValueSource {
  /**
   * The classified source string driving this target. A binding to a token
   * is the pure braced reference `"{the.path}"`; sources may also be literals
   * or expressions. Dispatch with `parseSource`; for the binding case,
   * `asPureReference(source)` yields the token path (null otherwise).
   */
  source: string;
  /** For composite sub-fields: "fontSize", "fontFamily", etc. If absent: atomic source */
  subField?: string;
  /** Optional color post-processing modifier riding on a color source. */
  modifier?: ColorModifier;
}

export interface ValueSourcesComponent {
  sources: Record<string, ValueSource>;
}

export interface TokenThemeOverridesComponent {
  overrides: Record<string, string>; // themeGroupId → themeId
}

// --- Node component bag ---

export interface NodeComponents {
  // ── Required ──────────────────────────
  transform: TransformComponent;
  appearance: AppearanceComponent;

  // ── Style ─────────────────────────────
  fills?: FillComponent;
  strokes?: StrokeComponent;
  effects?: EffectsComponent;
  cornerRadius?: CornerRadiusComponent;
  cornerSmoothing?: CornerSmoothingComponent;

  // ── Layout ────────────────────────────
  children?: ChildrenComponent;
  layoutChild?: FlexItemLayout;
  constraints?: ConstraintsComponent;
  layoutGrids?: LayoutGridComponent;

  // ── Content ───────────────────────────
  text?: TextComponent;
  points?: PointsComponent;
  arrowheads?: ArrowheadComponent;
  image?: ImageComponent;
  path?: PathComponent;
  /** Parametric params for `polygon` / `star` — the contour is DERIVED via the
   *  radial-shape kernel, never stored. See `radialShape`. */
  radialShape?: RadialShapeComponent;

  // ── Export ────────────────────────────
  exportSettings?: ExportSettingsComponent;

  // ── Component system ──────────────────
  componentSet?: ComponentSetComponent;
  componentVariant?: ComponentVariantComponent;
  componentLayer?: ComponentLayerComponent;
  instance?: InstanceComponent;
  instanceOverrides?: InstanceOverridesComponent;

  // ── Component properties ──────────────
  componentPropertyDefs?: ComponentPropertyDefsComponent; // on the set
  componentPropertyRefs?: ComponentPropertyRefsComponent; // on child nodes
  componentProperties?: ComponentPropertiesComponent; // on the instance

  // ── Tokens ──────────────────────
  valueSources?: ValueSourcesComponent;
  themeOverrides?: TokenThemeOverridesComponent;
}

/**
 * Keys of `NodeComponents` that are optional (can be removed from a node).
 * Required components (`transform`, `appearance`) are excluded — removing
 * them would produce an invalid node.
 */
export type OptionalComponentKey = {
  [K in keyof NodeComponents]-?: undefined extends NodeComponents[K]
    ? K
    : never;
}[keyof NodeComponents];

// --- Base node ---

/** Identifier of a node within a SceneGraph. Alias for the string used in `BaseNode.id`. */
export type NodeId = string;

export interface BaseNode {
  id: string;
  type: NodeType;
  name: string;
  parentId: string | null;
  components: NodeComponents;
}

type SceneLayoutSnapshot<Value> = Value extends object
  ? { readonly [Key in keyof Value]: SceneLayoutSnapshot<Value[Key]> }
  : Value;

/** Scene reads own immutable geometry/layout values. Paint and content payloads
 * retain their component-specific contracts; they are not recursively readonly. */
export type SceneNodeComponentsSnapshot = {
  readonly [Key in keyof NodeComponents]: Key extends
    | 'transform'
    | 'appearance'
    | 'children'
    | 'layoutChild'
    | 'constraints'
    ? SceneLayoutSnapshot<NodeComponents[Key]>
    : NodeComponents[Key];
};

/** Current scene value. Use editor operations for edits; factories and clones
 * return mutable BaseNode drafts that can be prepared before insertion. */
export interface SceneNodeSnapshot extends Readonly<
  Omit<BaseNode, 'components'>
> {
  readonly components: SceneNodeComponentsSnapshot;
}

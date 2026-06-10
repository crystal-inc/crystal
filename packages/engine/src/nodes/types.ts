import type * as Y from 'yjs';
import type { Fill, Stroke, Effect, BlendMode } from '@repo/paint';
import type { LayoutConfig, LayoutChildConfig } from '../layout/types';

export type NodeType =
  | 'frame'
  | 'rect'
  | 'ellipse'
  | 'text'
  | 'line'
  | 'arrow'
  | 'image'
  | 'path'
  | 'slice'
  | 'section'
  | 'boolean_operation';

// --- Component interfaces ---

export interface TransformComponent {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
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
  cornerRadius: number | [number, number, number, number];
}

export interface CornerSmoothingComponent {
  cornerSmoothing: number;
}

export interface ChildrenComponent {
  clipContent?: boolean;
  layout?: LayoutConfig | null;
}

export interface TextComponent {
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

export interface ImageComponent {
  src: string;
  fit: 'fill' | 'contain' | 'cover';
}

export interface EffectsComponent {
  effects: Effect[];
}

export type VertexType = 'straight' | 'mirrored' | 'asymmetric' | 'disconnected';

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
 * Non-destructive boolean operation marker (Figma/OpenPencil model). A
 * `boolean_operation` node is a CONTAINER whose operand children stay
 * editable — the silhouette (union/subtract/intersect/exclude of the
 * children's geometry) is computed at RENDER time, not baked into a path.
 * (Distinct from the destructive `paths/boolean.ts` polyclip on subpaths.)
 */
export interface BooleanOperationComponent {
  op: 'union' | 'subtract' | 'intersect' | 'exclude';
}

export interface ComponentComponent {
  isComponent: true;
}

export interface ComponentSetComponent {
  defaultVariantId: string;
}

export interface InstanceComponent {
  mainComponentId: string;
  activeVariantId: string;
}

// --- Variable binding ---

export interface VariableBinding {
  /** Dot-path to variable in set: "color.primary" or "heading.h1" (for composite) */
  variablePath: string;
  /** For composite sub-fields: "fontSize", "fontFamily", etc. If absent: atomic binding */
  subField?: string;
  /** Expected resolved type — for runtime validation */
  expectedType: string;
}

export interface VariableBindingsComponent {
  bindings: Record<string, VariableBinding>;
}

export interface VariableModeOverridesComponent {
  overrides: Record<string, string>;  // collectionId → modeId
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
  layoutChild?: LayoutChildConfig;

  // ── Content ───────────────────────────
  text?: TextComponent;
  points?: PointsComponent;
  arrowheads?: ArrowheadComponent;
  image?: ImageComponent;
  path?: PathComponent;
  booleanOperation?: BooleanOperationComponent;

  // ── Component system ──────────────────
  component?: ComponentComponent;
  componentSet?: ComponentSetComponent;
  instance?: InstanceComponent;

  // ── Variables ──────────────────────
  variableBindings?: VariableBindingsComponent;
  variableModeOverrides?: VariableModeOverridesComponent;
}

/**
 * Keys of `NodeComponents` that are optional (can be removed from a node).
 * Required components (`transform`, `appearance`) are excluded — removing
 * them would produce an invalid node.
 */
export type OptionalComponentKey = {
  [K in keyof NodeComponents]-?: undefined extends NodeComponents[K] ? K : never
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

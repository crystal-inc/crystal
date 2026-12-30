import {
  measureAnimationInstances,
  encodeAnimationInstances,
} from '../animations/encodeAnimationInstances';
import type { CanvasAnimationSnapshotInstance } from '../animations/types';
import { frameGrowthSize, writeFrameGrowth } from './encodeFrameGrowth';
import { ANIMATION_VERSION } from '../generated/deltaLayoutV2';
import type { AutoLayoutCanvasQuad } from './autoLayoutCanvasGeometry';
import {
  CHROME_SCENE_REVEAL_OFFSETS,
  CHROME_SCENE_REVEAL_RECORD_SIZE,
  CHROME_AUTO_LAYOUT_MARK_KINDS,
  CHROME_AUTO_LAYOUT_MARK_STATES,
  CHROME_AUTO_LAYOUT_MARK_OFFSETS,
  CHROME_AUTO_LAYOUT_MARK_RECORD_SIZE,
  CHROME_COMPONENT_SET_OUTLINE_OFFSETS,
  CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE,
  CHROME_CORNER_HANDLE_OFFSETS,
  CHROME_CORNER_HANDLE_RECORD_SIZE,
  CHROME_CURSOR_OFFSETS,
  CHROME_CURSOR_RECORD_SIZE,
  CHROME_HEADER_FLAGS,
  CHROME_HEADER_OFFSETS,
  CHROME_HEADER_SIZE,
  CHROME_HOVER_VERTEX_FLAGS,
  CHROME_HOVER_VERTEX_OFFSETS,
  CHROME_HOVER_VERTEX_RECORD_SIZE,
  CHROME_LABEL_ALIGNS,
  CHROME_LABEL_STYLES,
  CHROME_LABEL_OFFSETS,
  CHROME_LABEL_RECORD_SIZE,
  CHROME_LAYOUT_GRID_OFFSETS,
  CHROME_LAYOUT_GRID_RECORD_SIZE,
  CHROME_MARQUEE_OFFSETS,
  CHROME_MARQUEE_RECT_SIZE,
  CHROME_MEASURE_LINE_FLAGS,
  CHROME_MEASURE_LINE_OFFSETS,
  CHROME_MEASURE_LINE_RECORD_SIZE,
  CHROME_PATH_VERTEX_FLAGS,
  CHROME_PATH_VERTEX_OFFSETS,
  CHROME_PATH_VERTEX_RECORD_SIZE,
  CHROME_PEN_GUIDE_FLAGS,
  CHROME_PEN_GUIDE_OFFSETS,
  CHROME_PEN_GUIDE_RECORD_SIZE,
  CHROME_REMOTE_SELECTION_OFFSETS,
  CHROME_REMOTE_SELECTION_RECORD_SIZE,
  CHROME_SELECTION_FLAGS,
  CHROME_SELECTION_OFFSETS,
  CHROME_SELECTION_RECORD_SIZE,
  CHROME_SNAP_LINE_OFFSETS,
  CHROME_SNAP_LINE_RECORD_SIZE,
  CHROME_SNAP_CONTACT_RECORD_SIZE,
  CHROME_SNAP_CONTACT_OFFSETS,
  CHROME_THEMES,
} from '../generated/deltaLayoutV2';
import { assertU16Count } from '../delta/encodeSections';
import type {
  BoxLabelPlacement,
  EdgeAlign,
} from '../../rendering/helpers/boxLabelPlacement';

/**
 * Pure encoder for the chrome channel: the SEPARATE per-frame wire that pushes
 * editor chrome (selection boxes + handles, snap guides, marquee, hover outline,
 * container labels, remote cursors) to render-core. It mirrors the Rust
 * `decode_chrome` reader (`scene/chrome_state.rs`); ONE schema (`delta-v2.json`'s
 * chromeLayout) feeds both sides via the generated `CHROME_*` consts, so the two
 * can't drift.
 *
 * WIRE ORDER (the encode/decode contract): header, then `selectionCount`
 * selection records with optional contour vertices, `snapLineCount` snap-line records, marquee rect IF
 * `flags.hasMarquee` (the retired optional overlay slot is never emitted),
 * `hoverVertexCount` hover-contour vertex records,
 * `labelCount` label records,
 * `cursorCount` cursor records, `cornerHandleCount` corner-handle records,
 * `pathVertexCount` path-vertex records, `measureLineCount` measure-line records,
 * `remoteSelectionCount` remote-selection records, `penGuideCount` pen-guide
 * records, `layoutGridCount` layout-grid records, `componentSetOutlineCount`
 * Component Set outline records, auto-layout mark records, scene-reveal records, animation records and their tint arrays, then ONE trailing UTF-8 blob
 * holding each label's text then each cursor's name in record order (slice = its
 * `textByteLen` / `nameByteLen`). Corner-handle, path-vertex, measure-line,
 * remote-selection, pen-guide, layout-grid, Component Set outline and Auto Layout records
 * carry NO blob content.
 * They sit after the cursors, before the blob (corner handles, then path
 * vertices, then measure lines, then remote selections, then pen guides, then
 * layout grids, then Component Set outlines, then Auto Layout marks).
 *
 * Two-pass like the section encoders: `measureChrome` sizes the buffer, then
 * `encodeChrome` writes it and returns the END offset. All multi-byte values are
 * little-endian; colors are 0xRRGGBBAA straight (the channel's straight-alpha
 * convention, shared with the scene delta).
 */

/**
 * Convert the engine's degrees (the unit of every `TransformComponent.rotation`
 * / `getEffectiveWorldTransform().rotation`) into the RADIANS the chrome wire +
 * the Rust paint pass consume (`b.rotation.sin_cos()`). The producers of a
 * `FlatChromeBox` MUST call this: the wire contract is radians, the engine
 * speaks degrees, and `set_chrome` is the boundary between the two.
 */
export const degToRad = (deg: number): number => (deg * Math.PI) / 180;

/**
 * A world-space parallelogram: x/y top-left, w/h SIDE LENGTHS, rotation and
 * shear in radians.
 *
 * The shear is not decoration. A multi-selection resize stretches its members
 * along the selection box's axes, so a member sitting at an angle to that box
 * becomes a parallelogram, and an outline that carried rotation alone would
 * draw a rotated RECTANGLE around it, with its handles off the shape's corners.
 * `skew` is the same angle the engine's `TransformComponent.skew` holds and the
 * same one the body's D10 matrix paints with, in radians like `rotation`.
 */
export interface FlatChromeBox {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  skew: number;
}

/**
 * One vertex of a chrome contour: a world-space anchor plus the ABSOLUTE world
 * endpoints of its two bezier handles (not offsets: the producer has already
 * mapped them through the node's effective world affine, so render-core only
 * projects). A handle that is absent leaves its endpoint fields at zero and its
 * flag clear; the reader substitutes the anchor, which is the degenerate cubic
 * the engine's own contour walk uses for the same case.
 *
 * `startsSubPath` marks the first vertex of each ring. A shape with a hole is
 * two rings, and a flat list that lost the boundary would draw a line joining
 * them.
 */
export interface FlatChromeContourVertex {
  ax: number;
  ay: number;
  inX: number;
  inY: number;
  outX: number;
  outY: number;
  hasIn: boolean;
  hasOut: boolean;
  startsSubPath: boolean;
}

/**
 * The hover outline: the CONTOUR of the element the pointer is over, in world
 * space, plus which accent to draw it in.
 *
 * It is a contour rather than a box because hover promises "this is what one
 * click will select", and since a click lands on the shape as drawn, an outline
 * that followed the box would be showing the wrong promise. An element the hit
 * test has no contour for (text, a slice, a group, an instance) hands over
 * the four corners of its box through this same field, so there is one shape on
 * the wire and one thing to draw rather than a list of types.
 *
 * Every ring is drawn CLOSED, and the wire carries no "closed" flag to say
 * otherwise. That is the settled rule "hover mirrors the hit test" taken
 * literally: the hit test closes an open subpath implicitly, because a fill
 * closes what the outline leaves open, so the closing edge really is a boundary
 * of the region one click takes. It costs one thing, and it is worth knowing,
 * on an OPEN path there is a short stretch of outline with no stroke painted
 * under it. Drawing that ring open instead would mean outlining less than the
 * click takes, which is the promise this whole outline exists to keep.
 */
export interface FlatChromeHover {
  contour: readonly FlatChromeContourVertex[];
  usesComponentAccent: boolean;
}

/** One selected node's chrome: bounding box + the decorations to draw for it. */
export interface FlatChromeSelection {
  /** Member outline, encoded with the same contour vertices as hover. */
  contour?: readonly FlatChromeContourVertex[];
  bbox: FlatChromeBox;
  usesComponentAccent: boolean;
  isPrimary: boolean;
  showHandles: boolean;
  isDropTarget: boolean;
  /** Which of the 8 transform handles are active (bitmask). */
  handleMask: number;
}

/** A snap guide line. `axis` 0 = vertical at world x=value; 1 = horizontal at y=value. */
export interface FlatChromeSnapLine {
  axis: 0 | 1;
  value: number;
  from: number;
  to: number;
  contacts: readonly { x: number; y: number }[];
}

/** A plain axis-aligned world-space rectangle. */
export interface FlatChromeRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A marquee selection rectangle (axis-aligned, no rotation field on the wire). */
export type FlatChromeMarquee = FlatChromeRect;

/**
 * A label attached to something on the canvas: a container's name, a
 * selection's size badge, a measurement number. `text` lands in the trailing
 * blob.
 *
 * The record is a RESOLVED PLACEMENT rather than a box. TypeScript owns which
 * visual edge the label hangs off, which way it reads and where along that edge
 * it sits (`@repo/renderer`'s `boxLabelPlacement`); what crosses the wire is the
 * answer: a world anchor ON that edge, the readable unit tangent, the outward
 * unit normal, and the clearance in CSS px. Render-core projects the anchor with
 * the live viewport, keeps the directions (the projection is a positive uniform
 * scale, so it maps a direction to itself), applies the gap in screen pixels and
 * paints. It never chooses an edge of its own, which is what stops the painted
 * pixels drifting from the collision bounds and the click target.
 *
 * A box would not have been enough: it carries no shear, so a sheared frame's
 * corners could not be reproduced, and it leaves the corner choice to be made a
 * second time at the other end.
 */
export interface FlatChromeLabel {
  /** World anchor on the source edge: the gap is NOT applied yet. */
  anchorX: number;
  anchorY: number;
  /** Readable unit tangent in world space; the text runs along it. */
  tangentX: number;
  tangentY: number;
  /** Outward unit normal in world space; the label sits this way off the edge. */
  normalX: number;
  normalY: number;
  /** Outside clearance in CSS px. Canvas zoom never scales it. */
  gapPx: number;
  /** Font size in CSS px. */
  fontSize: number;
  /** The glyph colour, 0xRRGGBBAA straight. */
  color: number;
  /** Where the label sits along the readable tangent. */
  align: EdgeAlign;
  text: string;
  /** The producer has already checked the available edge width. */
  fitBasedVisibility?: boolean;
  /**
   * Draw the glyphs inside a bordered tag (a section's name). Absent: plain
   * glyphs, a frame's name, a selection's dimensions, a measurement. The gap
   * is then the clearance to the tag's near side.
   */
  pill?: ChromeLabelPill;
}

/** A label's tag, sized by the producer so the click quad and the paint agree. */
export interface ChromeLabelPill {
  /** Fill, 0xRRGGBBAA straight. */
  background: number;
  /** Hairline border, 0xRRGGBBAA straight. */
  border: number;
  /** Inset from the glyphs to the tag's edge, CSS px. */
  padXPx: number;
  padYPx: number;
  /** Corner radius, CSS px. */
  radiusPx: number;
}

/** The placement half of a label record. Everything `boxLabelPlacement` decides. */
export type FlatChromeLabelPlacement = Pick<
  FlatChromeLabel,
  | 'anchorX'
  | 'anchorY'
  | 'tangentX'
  | 'tangentY'
  | 'normalX'
  | 'normalY'
  | 'gapPx'
  | 'align'
>;

/**
 * Spell a resolved placement onto the record's flat fields.
 *
 * Both producers that hang a label off a box, the container name and the size
 * badge, carry the placement across UNCHANGED, so the flattening is written
 * once here rather than as two identical lists of eight fields that would then
 * have to be kept in step. It takes the WORLD placement deliberately: a screen
 * one is not assignable, and the wire carries world.
 *
 * A label that hangs off nothing (a measurement number) states its own
 * placement directly and does not come through here.
 */
export function labelPlacementFields(
  placement: BoxLabelPlacement,
): FlatChromeLabelPlacement {
  return {
    anchorX: placement.anchor.x,
    anchorY: placement.anchor.y,
    tangentX: placement.tangent.x,
    tangentY: placement.tangent.y,
    normalX: placement.normal.x,
    normalY: placement.normal.y,
    gapPx: placement.gapPx,
    align: placement.align,
  };
}

/** A remote collaborator's cursor; `name` lands in the trailing blob. */
export interface FlatChromeCursor {
  x: number;
  y: number;
  /** 0xRRGGBBAA straight. */
  color: number;
  name: string;
}

/**
 * A remote collaborator's selection box (7f.3): a rotated world box drawn in THAT
 * user's color. Separate from the local `FlatChromeSelection` (which derives color
 * from flags + theme + carries handles) so the remote-peer path never disturbs the
 * local-selection draw: a remote box is a plain colored outline, no handles.
 */
export interface FlatRemoteSelection {
  x: number;
  y: number;
  w: number;
  h: number;
  /**
   * Rotation in RADIANS (the wire contract: same as every `FlatChromeBox`). This
   * record has NO production producer yet (multiplayer not live); when the
   * flip-time producer lands, it MUST pass the peer's world rotation (engine
   * DEGREES) through `degToRad` before writing this field, exactly the trap
   * commit e03f50e2 fixed for the local selection record. A raw-degrees value
   * here paints the remote box at the wrong angle.
   */
  rotation: number;
  /** The remote user's color, 0xRRGGBBAA straight. */
  color: number;
}

/**
 * The corner-radius drag handles for the single eligible selected node: its world
 * box (x/y top-left, w/h, rotation/skew in RADIANS: producers go through `degToRad`)
 * plus the four effective corner radii (TL/TR/BR/BL) in world units. PURE WORLD:
 * the render-core chrome pass applies the 16px screen-floor + the 3.5px circle +
 * the 1px stroke render-side (constant-px), so the raw radii (not the inset
 * offsets) ride the wire.
 */
export interface FlatCornerHandles {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Rotation in radians (the wire contract; see `degToRad`). */
  rotation: number;
  /** Shear in radians (the wire contract; see `degToRad`). */
  skew: number;
  /** Effective corner radii in world units, TL/TR/BR/BL order. */
  radii: [number, number, number, number];
}

/**
 * One path-edit overlay vertex: the anchor + the two optional bezier control-
 * handle ENDPOINTS, all in PURE WORLD space. The producer
 * (`collectPathEditChrome`) applies the node's effective world affine to each
 * local vertex + handle point, so the handles ride the wire as ABSOLUTE world
 * points (NOT offsets) and the render-core pass just projects. `hasIn` / `hasOut`
 * gate whether each handle is drawn; the unused endpoint fields stay zero.
 */
export interface FlatPathVertex {
  ax: number;
  ay: number;
  inX: number;
  inY: number;
  outX: number;
  outY: number;
  hasIn: boolean;
  hasOut: boolean;
}

/**
 * One live-measurement dimension line (7c.2): a PURE WORLD segment between the
 * dragged box's edge and its nearest neighbor / parent edge, with optional short
 * perpendicular end-ticks. The render-core chrome pass projects the endpoints +
 * draws the 1px red segment + constant-px ticks. The distance NUMBER is a SEPARATE
 * red `FlatChromeLabel` anchored at the segment midpoint (the existing label path),
 * NOT part of this record.
 */
export interface FlatMeasureLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  startTick: boolean;
  endTick: boolean;
  /**
   * Equal-spacing affordance (7c.3): when set, the render-core pass draws a small
   * `=` marker at the segment midpoint; the "distribute evenly" cue for gaps
   * that have equalized during a drag. Optional (defaults to false on the wire).
   */
  equalMark?: boolean;
}

/**
 * One pen-creation affordance (9b.12), all coords PURE WORLD. Drawn in the
 * selection color by the render-core chrome pass. THREE shapes ride the one
 * record, discriminated by flags:
 *
 * - `isRubberBand`: a line from the last placed vertex `(x1,y1)` to the live
 *   cursor `(x2,y2)` (the transient rubber-band segment).
 * - `isHint`: a ring at `(x1,y1)` (the "there's a vertex here" cursor-proximity
 *   hint); `x2`/`y2` unused.
 * - `isHint` + `isConnect`: additionally an amber `×` close-path cross at
 *   `(x1,y1)` ("click here will close/connect").
 *
 * The pen's vertex squares + bezier control handles are NOT pen guides. They
 * reuse the `pathVertices` records (same screen-space shapes as path-edit).
 */
export interface FlatPenGuide {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  isRubberBand: boolean;
  isHint: boolean;
  isConnect: boolean;
}

/**
 * One layout-grid overlay band (L2b): an axis-aligned WORLD-space band rect
 * (x/y top-left, w/h) plus its fill color. The producer
 * (`collectLayoutGridsChrome`) projects the engine's frame-local
 * `computeGridLines` bands to world by the frame's world offset (rotation is not
 * applied: bands are axis-aligned, the documented v1 limitation), so this rides
 * the wire as a plain world rect. The render-core chrome pass fills each rect at
 * `world_to_device` (zoom-crisp, scales with content). `color` is the grid's own
 * RGBA packed straight (`0xRRGGBBAA`): its own (usually low) alpha carries the
 * translucent overlay look, no extra alpha applied render-side.
 */
export interface FlatLayoutGrid {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 0xRRGGBBAA straight: the grid's own (usually low-alpha) fill color. */
  color: number;
}

/** Auto Layout chrome in WORLD space. Content-dash/gap-band use four corners.
 * Linear kinds use points[0..1] as segment ENDPOINTS, repeated in points[2..3].
 * Rust projects the segment and derives its midpoint for the constant CSS-pixel
 * handle. Labels (including signed values and Auto) use FlatChromeLabel. */
export interface FlatAutoLayoutMark {
  kind: keyof typeof CHROME_AUTO_LAYOUT_MARK_KINDS;
  points: AutoLayoutCanvasQuad;
  color: number;
  state: keyof typeof CHROME_AUTO_LAYOUT_MARK_STATES;
}

/** Render-only, node-local wipe; absent from scene deltas, export and snapshots. */
export interface FlatSceneReveal {
  heightTransition?: import('../SceneReveal').FrameHeightTransition;
  id: number;
  clip: number;
  opacity: number;
}

/** The most records of one kind a chrome buffer carries: its header counts each in a u16. */
export const MAX_CHROME_RECORDS = 0xffff;

/** The full chrome snapshot for one frame: mirrors the Rust `ChromeState`. */
export interface FlatChromeState {
  sceneReveals?: readonly FlatSceneReveal[];
  animations?: readonly CanvasAnimationSnapshotInstance[];
  selection: FlatChromeSelection[];
  snapLines: FlatChromeSnapLine[];
  /** Marquee rectangle, or null for no marquee. */
  marquee: FlatChromeMarquee | null;
  /** Hover outline contour, or null for nothing hovered. */
  hover: FlatChromeHover | null;
  labels: FlatChromeLabel[];
  cursors: FlatChromeCursor[];
  /** Corner-radius drag handles for the single eligible node (empty otherwise). */
  cornerHandles: FlatCornerHandles[];
  /** Path-edit overlay vertices for the single node being edited (empty otherwise). */
  pathVertices: FlatPathVertex[];
  /** Live-measurement dimension lines for the active drag (empty otherwise). */
  measureLines: FlatMeasureLine[];
  /** Remote collaborators' colored selection boxes (empty until multiplayer). */
  remoteSelections: FlatRemoteSelection[];
  /** Pen-creation affordances for the active pen gesture (empty otherwise). */
  penGuides: FlatPenGuide[];
  /** Layout-grid overlay bands for every frame-with-grids (empty otherwise). */
  layoutGrids: FlatLayoutGrid[];
  /** Persistent dashed wrappers for Component Sets with at least two variants. */
  componentSetOutlines: FlatChromeRect[];
  autoLayoutMarks: FlatAutoLayoutMark[];
  /** Theme selection accent color, 0xRRGGBBAA straight. */
  selectionColor: number;
  /** Component-family selection accent color, 0xRRGGBBAA straight. */
  componentSelectionColor: number;
  theme: 'light' | 'dark';
}

function writeContour(
  view: DataView,
  off: number,
  contour: readonly FlatChromeContourVertex[],
): number {
  for (const vertex of contour) {
    view.setFloat32(off + CHROME_HOVER_VERTEX_OFFSETS.ax, vertex.ax, true);
    view.setFloat32(off + CHROME_HOVER_VERTEX_OFFSETS.ay, vertex.ay, true);
    view.setFloat32(off + CHROME_HOVER_VERTEX_OFFSETS.inX, vertex.inX, true);
    view.setFloat32(off + CHROME_HOVER_VERTEX_OFFSETS.inY, vertex.inY, true);
    view.setFloat32(off + CHROME_HOVER_VERTEX_OFFSETS.outX, vertex.outX, true);
    view.setFloat32(off + CHROME_HOVER_VERTEX_OFFSETS.outY, vertex.outY, true);
    let recFlags = 0;
    if (vertex.hasIn) recFlags |= CHROME_HOVER_VERTEX_FLAGS.HAS_IN;
    if (vertex.hasOut) recFlags |= CHROME_HOVER_VERTEX_FLAGS.HAS_OUT;
    if (vertex.startsSubPath)
      recFlags |= CHROME_HOVER_VERTEX_FLAGS.STARTS_SUB_PATH;
    view.setUint8(off + CHROME_HOVER_VERTEX_OFFSETS.flags, recFlags);
    // _pad u8x3 stays zero.
    off += CHROME_HOVER_VERTEX_RECORD_SIZE;
  }
  return off;
}

const utf8Encoder = new TextEncoder();

/** One byte source for both sizing and writing the chrome text blob. */
export type ChromeTextBytes = (text: string) => Uint8Array;
const encodeTextBytes: ChromeTextBytes = (text) => utf8Encoder.encode(text);

/** Total byte size of the chrome buffer for `state` (header + records + blob). */
export function measureChrome(
  state: FlatChromeState,
  textBytes: ChromeTextBytes = encodeTextBytes,
  growthSize = frameGrowthSize(state),
): number {
  let size = CHROME_HEADER_SIZE + growthSize;
  size += measureAnimationInstances(state.animations ?? []);
  size += (state.sceneReveals?.length ?? 0) * CHROME_SCENE_REVEAL_RECORD_SIZE;
  size += state.autoLayoutMarks.length * CHROME_AUTO_LAYOUT_MARK_RECORD_SIZE;
  size += state.selection.length * CHROME_SELECTION_RECORD_SIZE;
  for (const selection of state.selection)
    size += (selection.contour?.length ?? 0) * CHROME_HOVER_VERTEX_RECORD_SIZE;
  size += state.snapLines.length * CHROME_SNAP_LINE_RECORD_SIZE;
  for (const line of state.snapLines)
    size += line.contacts.length * CHROME_SNAP_CONTACT_RECORD_SIZE;
  if (state.marquee !== null) size += CHROME_MARQUEE_RECT_SIZE;
  if (state.hover !== null)
    size += state.hover.contour.length * CHROME_HOVER_VERTEX_RECORD_SIZE;
  size += state.labels.length * CHROME_LABEL_RECORD_SIZE;
  size += state.cursors.length * CHROME_CURSOR_RECORD_SIZE;
  size += state.cornerHandles.length * CHROME_CORNER_HANDLE_RECORD_SIZE;
  size += state.pathVertices.length * CHROME_PATH_VERTEX_RECORD_SIZE;
  size += state.measureLines.length * CHROME_MEASURE_LINE_RECORD_SIZE;
  size += state.remoteSelections.length * CHROME_REMOTE_SELECTION_RECORD_SIZE;
  size += state.penGuides.length * CHROME_PEN_GUIDE_RECORD_SIZE;
  size += state.layoutGrids.length * CHROME_LAYOUT_GRID_RECORD_SIZE;
  size +=
    state.componentSetOutlines.length *
    CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE;
  for (const label of state.labels) size += textBytes(label.text).length;
  for (const cursor of state.cursors) size += textBytes(cursor.name).length;
  return size;
}

/**
 * Write the chrome buffer for `state` into `view` at `off`. Returns the END
 * offset (= `off + measureChrome(state)`), so callers can assert the buffer was
 * filled exactly. Counts are guarded against the u16 wire max.
 */
export function encodeChrome(
  view: DataView,
  off: number,
  state: FlatChromeState,
  textBytes: ChromeTextBytes = encodeTextBytes,
  growthSize = frameGrowthSize(state),
): number {
  const start = off;

  // -- header ------------------------------------------------------------
  view.setUint16(
    off + CHROME_HEADER_OFFSETS.selectionCount,
    assertU16Count(state.selection.length, 'chrome selection'),
    true,
  );
  view.setUint16(
    off + CHROME_HEADER_OFFSETS.snapLineCount,
    assertU16Count(state.snapLines.length, 'chrome snap line'),
    true,
  );
  view.setUint16(
    off + CHROME_HEADER_OFFSETS.labelCount,
    assertU16Count(state.labels.length, 'chrome label'),
    true,
  );
  view.setUint16(
    off + CHROME_HEADER_OFFSETS.cursorCount,
    assertU16Count(state.cursors.length, 'chrome cursor'),
    true,
  );
  view.setUint16(
    off + CHROME_HEADER_OFFSETS.cornerHandleCount,
    assertU16Count(state.cornerHandles.length, 'chrome corner handle'),
    true,
  );
  view.setUint16(
    off + CHROME_HEADER_OFFSETS.pathVertexCount,
    assertU16Count(state.pathVertices.length, 'chrome path vertex'),
    true,
  );
  view.setUint16(
    off + CHROME_HEADER_OFFSETS.measureLineCount,
    assertU16Count(state.measureLines.length, 'chrome measure line'),
    true,
  );
  view.setUint16(
    off + CHROME_HEADER_OFFSETS.remoteSelectionCount,
    assertU16Count(state.remoteSelections.length, 'chrome remote selection'),
    true,
  );
  view.setUint16(
    off + CHROME_HEADER_OFFSETS.penGuideCount,
    assertU16Count(state.penGuides.length, 'chrome pen guide'),
    true,
  );
  view.setUint16(
    off + CHROME_HEADER_OFFSETS.layoutGridCount,
    assertU16Count(state.layoutGrids.length, 'chrome layout grid'),
    true,
  );
  view.setUint16(
    off + CHROME_HEADER_OFFSETS.componentSetOutlineCount,
    assertU16Count(
      state.componentSetOutlines.length,
      'chrome component set outline',
    ),
    true,
  );
  view.setUint16(
    off + CHROME_HEADER_OFFSETS.hoverVertexCount,
    assertU16Count(state.hover?.contour.length ?? 0, 'chrome hover vertex'),
    true,
  );
  view.setUint16(
    off + CHROME_HEADER_OFFSETS.autoLayoutMarkCount,
    assertU16Count(state.autoLayoutMarks.length, 'chrome auto layout mark'),
    true,
  );
  view.setUint16(
    off + CHROME_HEADER_OFFSETS.sceneRevealCount,
    assertU16Count(state.sceneReveals?.length ?? 0, 'chrome scene reveal'),
    true,
  );
  let flags = growthSize ? CHROME_HEADER_FLAGS.HAS_FRAME_GROWTH : 0;
  if (state.marquee !== null) flags |= CHROME_HEADER_FLAGS.HAS_MARQUEE;
  if (state.hover !== null) flags |= CHROME_HEADER_FLAGS.HAS_HOVER;
  if (state.hover?.usesComponentAccent)
    flags |= CHROME_HEADER_FLAGS.HOVER_USES_COMPONENT_ACCENT;
  view.setUint16(off + CHROME_HEADER_OFFSETS.flags, flags, true);
  view.setUint8(off + CHROME_HEADER_OFFSETS.theme, CHROME_THEMES[state.theme]);
  // _pad u8 @11 stays zero.
  view.setUint32(
    off + CHROME_HEADER_OFFSETS.selectionColor,
    state.selectionColor >>> 0,
    true,
  );
  view.setUint32(
    off + CHROME_HEADER_OFFSETS.componentSelectionColor,
    state.componentSelectionColor >>> 0,
    true,
  );
  view.setUint16(
    off + CHROME_HEADER_OFFSETS.animationCount,
    state.animations?.length ?? 0,
    true,
  );
  view.setUint16(
    off + CHROME_HEADER_OFFSETS.animationVersion,
    ANIMATION_VERSION,
    true,
  );
  off += CHROME_HEADER_SIZE;

  // -- selection records -------------------------------------------------
  for (const sel of state.selection) {
    view.setFloat32(off + CHROME_SELECTION_OFFSETS.x, sel.bbox.x, true);
    view.setFloat32(off + CHROME_SELECTION_OFFSETS.y, sel.bbox.y, true);
    view.setFloat32(off + CHROME_SELECTION_OFFSETS.w, sel.bbox.w, true);
    view.setFloat32(off + CHROME_SELECTION_OFFSETS.h, sel.bbox.h, true);
    view.setFloat32(
      off + CHROME_SELECTION_OFFSETS.rotation,
      sel.bbox.rotation,
      true,
    );
    view.setFloat32(off + CHROME_SELECTION_OFFSETS.skew, sel.bbox.skew, true);
    let recFlags = 0;
    if (sel.usesComponentAccent)
      recFlags |= CHROME_SELECTION_FLAGS.USES_COMPONENT_ACCENT;
    if (sel.isPrimary) recFlags |= CHROME_SELECTION_FLAGS.IS_PRIMARY;
    if (sel.showHandles) recFlags |= CHROME_SELECTION_FLAGS.SHOW_HANDLES;
    if (sel.isDropTarget) recFlags |= CHROME_SELECTION_FLAGS.IS_DROP_TARGET;
    view.setUint8(off + CHROME_SELECTION_OFFSETS.flags, recFlags);
    view.setUint8(
      off + CHROME_SELECTION_OFFSETS.handleMask,
      sel.handleMask & 0xff,
    );
    view.setUint16(
      off + CHROME_SELECTION_OFFSETS.contourVertexCount,
      assertU16Count(sel.contour?.length ?? 0, 'selection contour'),
      true,
    );
    off += CHROME_SELECTION_RECORD_SIZE;
    off = writeContour(view, off, sel.contour ?? []);
  }

  // -- snap line records -------------------------------------------------
  for (const line of state.snapLines) {
    view.setUint8(off + CHROME_SNAP_LINE_OFFSETS.axis, line.axis);
    view.setUint16(
      off + CHROME_SNAP_LINE_OFFSETS.contactCount,
      assertU16Count(line.contacts.length, 'snap contacts'),
      true,
    );
    view.setFloat32(off + CHROME_SNAP_LINE_OFFSETS.from, line.from, true);
    view.setFloat32(off + CHROME_SNAP_LINE_OFFSETS.to, line.to, true);
    view.setFloat32(off + CHROME_SNAP_LINE_OFFSETS.value, line.value, true);
    off += CHROME_SNAP_LINE_RECORD_SIZE;
    for (const point of line.contacts) {
      view.setFloat32(off + CHROME_SNAP_CONTACT_OFFSETS.x, point.x, true);
      view.setFloat32(off + CHROME_SNAP_CONTACT_OFFSETS.y, point.y, true);
      off += CHROME_SNAP_CONTACT_RECORD_SIZE;
    }
  }

  // -- marquee rect (gated on flag): axis-aligned, no rotation field ----
  if (state.marquee !== null) {
    view.setFloat32(off + CHROME_MARQUEE_OFFSETS.x, state.marquee.x, true);
    view.setFloat32(off + CHROME_MARQUEE_OFFSETS.y, state.marquee.y, true);
    view.setFloat32(off + CHROME_MARQUEE_OFFSETS.w, state.marquee.w, true);
    view.setFloat32(off + CHROME_MARQUEE_OFFSETS.h, state.marquee.h, true);
    off += CHROME_MARQUEE_RECT_SIZE;
  }

  // -- hover contour vertices (count in the header, gated on flag) -------
  off = writeContour(view, off, state.hover?.contour ?? []);

  // -- label records (text goes in the trailing blob) --------------------
  // The trailing blob starts after every fixed-size record group. Track its
  // running offset so label/cursor records carry their byteLen while their bytes
  // accumulate at the tail (the same scheme as the text section).
  let blobOff =
    off +
    growthSize +
    measureAnimationInstances(state.animations ?? []) +
    (state.sceneReveals?.length ?? 0) * CHROME_SCENE_REVEAL_RECORD_SIZE +
    state.autoLayoutMarks.length * CHROME_AUTO_LAYOUT_MARK_RECORD_SIZE +
    state.labels.length * CHROME_LABEL_RECORD_SIZE +
    state.cursors.length * CHROME_CURSOR_RECORD_SIZE +
    state.cornerHandles.length * CHROME_CORNER_HANDLE_RECORD_SIZE +
    state.pathVertices.length * CHROME_PATH_VERTEX_RECORD_SIZE +
    state.measureLines.length * CHROME_MEASURE_LINE_RECORD_SIZE +
    state.remoteSelections.length * CHROME_REMOTE_SELECTION_RECORD_SIZE +
    state.penGuides.length * CHROME_PEN_GUIDE_RECORD_SIZE +
    state.layoutGrids.length * CHROME_LAYOUT_GRID_RECORD_SIZE +
    state.componentSetOutlines.length *
      CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE;
  const outputBytes = new Uint8Array(
    view.buffer,
    view.byteOffset,
    view.byteLength,
  );

  for (const label of state.labels) {
    const bytes = textBytes(label.text);
    view.setFloat32(off + CHROME_LABEL_OFFSETS.anchorX, label.anchorX, true);
    view.setFloat32(off + CHROME_LABEL_OFFSETS.anchorY, label.anchorY, true);
    view.setFloat32(off + CHROME_LABEL_OFFSETS.tangentX, label.tangentX, true);
    view.setFloat32(off + CHROME_LABEL_OFFSETS.tangentY, label.tangentY, true);
    view.setFloat32(off + CHROME_LABEL_OFFSETS.normalX, label.normalX, true);
    view.setFloat32(off + CHROME_LABEL_OFFSETS.normalY, label.normalY, true);
    view.setFloat32(off + CHROME_LABEL_OFFSETS.gapPx, label.gapPx, true);
    view.setFloat32(
      off + CHROME_LABEL_OFFSETS.fontSizePx,
      label.fontSize,
      true,
    );
    view.setUint32(off + CHROME_LABEL_OFFSETS.color, label.color >>> 0, true);
    view.setUint8(
      off + CHROME_LABEL_OFFSETS.fitBasedVisibility,
      label.fitBasedVisibility ? 1 : 0,
    );
    view.setUint8(
      off + CHROME_LABEL_OFFSETS.align,
      CHROME_LABEL_ALIGNS[label.align],
    );
    view.setUint8(
      off + CHROME_LABEL_OFFSETS.style,
      label.pill ? CHROME_LABEL_STYLES.pill : CHROME_LABEL_STYLES.plain,
    );
    // _pad u8 @39 stays zero.
    view.setUint16(
      off + CHROME_LABEL_OFFSETS.textByteLen,
      assertU16Count(bytes.length, 'chrome label text byte'),
      true,
    );
    // _pad2 u16 @42 stays zero, and so do the pill fields of a plain label.
    if (label.pill) {
      const pill = label.pill;
      view.setUint32(
        off + CHROME_LABEL_OFFSETS.pillBackground,
        pill.background >>> 0,
        true,
      );
      view.setUint32(
        off + CHROME_LABEL_OFFSETS.pillBorder,
        pill.border >>> 0,
        true,
      );
      view.setFloat32(off + CHROME_LABEL_OFFSETS.pillPadXPx, pill.padXPx, true);
      view.setFloat32(off + CHROME_LABEL_OFFSETS.pillPadYPx, pill.padYPx, true);
      view.setFloat32(
        off + CHROME_LABEL_OFFSETS.pillRadiusPx,
        pill.radiusPx,
        true,
      );
    }
    off += CHROME_LABEL_RECORD_SIZE;
    outputBytes.set(bytes, blobOff);
    blobOff += bytes.length;
  }

  // -- cursor records (name goes in the trailing blob) -------------------
  for (const cursor of state.cursors) {
    const bytes = textBytes(cursor.name);
    view.setFloat32(off + CHROME_CURSOR_OFFSETS.x, cursor.x, true);
    view.setFloat32(off + CHROME_CURSOR_OFFSETS.y, cursor.y, true);
    view.setUint32(off + CHROME_CURSOR_OFFSETS.color, cursor.color >>> 0, true);
    view.setUint16(
      off + CHROME_CURSOR_OFFSETS.nameByteLen,
      assertU16Count(bytes.length, 'chrome cursor name byte'),
      true,
    );
    // _pad u16 @14 stays zero.
    off += CHROME_CURSOR_RECORD_SIZE;
    outputBytes.set(bytes, blobOff);
    blobOff += bytes.length;
  }

  // -- corner-handle records (no blob content; after cursors, before blob) --
  for (const ch of state.cornerHandles) {
    view.setFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.x, ch.x, true);
    view.setFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.y, ch.y, true);
    view.setFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.w, ch.w, true);
    view.setFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.h, ch.h, true);
    view.setFloat32(
      off + CHROME_CORNER_HANDLE_OFFSETS.rotation,
      ch.rotation,
      true,
    );
    view.setFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.skew, ch.skew, true);
    view.setFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.r0, ch.radii[0], true);
    view.setFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.r1, ch.radii[1], true);
    view.setFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.r2, ch.radii[2], true);
    view.setFloat32(off + CHROME_CORNER_HANDLE_OFFSETS.r3, ch.radii[3], true);
    off += CHROME_CORNER_HANDLE_RECORD_SIZE;
  }

  // -- path-vertex records (no blob content; after corner handles, before blob) --
  for (const pv of state.pathVertices) {
    view.setFloat32(off + CHROME_PATH_VERTEX_OFFSETS.ax, pv.ax, true);
    view.setFloat32(off + CHROME_PATH_VERTEX_OFFSETS.ay, pv.ay, true);
    view.setFloat32(off + CHROME_PATH_VERTEX_OFFSETS.inX, pv.inX, true);
    view.setFloat32(off + CHROME_PATH_VERTEX_OFFSETS.inY, pv.inY, true);
    view.setFloat32(off + CHROME_PATH_VERTEX_OFFSETS.outX, pv.outX, true);
    view.setFloat32(off + CHROME_PATH_VERTEX_OFFSETS.outY, pv.outY, true);
    let recFlags = 0;
    if (pv.hasIn) recFlags |= CHROME_PATH_VERTEX_FLAGS.HAS_IN;
    if (pv.hasOut) recFlags |= CHROME_PATH_VERTEX_FLAGS.HAS_OUT;
    view.setUint8(off + CHROME_PATH_VERTEX_OFFSETS.flags, recFlags);
    // _pad u8x3 stays zero.
    off += CHROME_PATH_VERTEX_RECORD_SIZE;
  }

  // -- measure-line records (no blob content; after path vertices, before blob) --
  for (const ml of state.measureLines) {
    view.setFloat32(off + CHROME_MEASURE_LINE_OFFSETS.x1, ml.x1, true);
    view.setFloat32(off + CHROME_MEASURE_LINE_OFFSETS.y1, ml.y1, true);
    view.setFloat32(off + CHROME_MEASURE_LINE_OFFSETS.x2, ml.x2, true);
    view.setFloat32(off + CHROME_MEASURE_LINE_OFFSETS.y2, ml.y2, true);
    let recFlags = 0;
    if (ml.startTick) recFlags |= CHROME_MEASURE_LINE_FLAGS.START_TICK;
    if (ml.endTick) recFlags |= CHROME_MEASURE_LINE_FLAGS.END_TICK;
    if (ml.equalMark) recFlags |= CHROME_MEASURE_LINE_FLAGS.EQUAL_MARK;
    view.setUint8(off + CHROME_MEASURE_LINE_OFFSETS.flags, recFlags);
    // _pad u8x3 stays zero.
    off += CHROME_MEASURE_LINE_RECORD_SIZE;
  }

  // -- remote-selection records (no blob content; after measure lines, before blob) --
  for (const remote of state.remoteSelections) {
    view.setFloat32(off + CHROME_REMOTE_SELECTION_OFFSETS.x, remote.x, true);
    view.setFloat32(off + CHROME_REMOTE_SELECTION_OFFSETS.y, remote.y, true);
    view.setFloat32(off + CHROME_REMOTE_SELECTION_OFFSETS.w, remote.w, true);
    view.setFloat32(off + CHROME_REMOTE_SELECTION_OFFSETS.h, remote.h, true);
    view.setFloat32(
      off + CHROME_REMOTE_SELECTION_OFFSETS.rotation,
      remote.rotation,
      true,
    );
    view.setUint32(
      off + CHROME_REMOTE_SELECTION_OFFSETS.color,
      remote.color >>> 0,
      true,
    );
    off += CHROME_REMOTE_SELECTION_RECORD_SIZE;
  }

  // -- pen-guide records (no blob content; after remote selections, before blob) --
  for (const pen of state.penGuides) {
    view.setFloat32(off + CHROME_PEN_GUIDE_OFFSETS.x1, pen.x1, true);
    view.setFloat32(off + CHROME_PEN_GUIDE_OFFSETS.y1, pen.y1, true);
    view.setFloat32(off + CHROME_PEN_GUIDE_OFFSETS.x2, pen.x2, true);
    view.setFloat32(off + CHROME_PEN_GUIDE_OFFSETS.y2, pen.y2, true);
    let recFlags = 0;
    if (pen.isRubberBand) recFlags |= CHROME_PEN_GUIDE_FLAGS.IS_RUBBER_BAND;
    if (pen.isHint) recFlags |= CHROME_PEN_GUIDE_FLAGS.IS_HINT;
    if (pen.isConnect) recFlags |= CHROME_PEN_GUIDE_FLAGS.IS_CONNECT;
    view.setUint8(off + CHROME_PEN_GUIDE_OFFSETS.flags, recFlags);
    // _pad u8x3 stays zero.
    off += CHROME_PEN_GUIDE_RECORD_SIZE;
  }

  // -- layout-grid records (no blob content; after pen guides) --
  for (const grid of state.layoutGrids) {
    view.setFloat32(off + CHROME_LAYOUT_GRID_OFFSETS.x, grid.x, true);
    view.setFloat32(off + CHROME_LAYOUT_GRID_OFFSETS.y, grid.y, true);
    view.setFloat32(off + CHROME_LAYOUT_GRID_OFFSETS.w, grid.w, true);
    view.setFloat32(off + CHROME_LAYOUT_GRID_OFFSETS.h, grid.h, true);
    view.setUint32(
      off + CHROME_LAYOUT_GRID_OFFSETS.color,
      grid.color >>> 0,
      true,
    );
    off += CHROME_LAYOUT_GRID_RECORD_SIZE;
  }

  // -- Component Set outline records ----------------
  for (const outline of state.componentSetOutlines) {
    view.setFloat32(
      off + CHROME_COMPONENT_SET_OUTLINE_OFFSETS.x,
      outline.x,
      true,
    );
    view.setFloat32(
      off + CHROME_COMPONENT_SET_OUTLINE_OFFSETS.y,
      outline.y,
      true,
    );
    view.setFloat32(
      off + CHROME_COMPONENT_SET_OUTLINE_OFFSETS.w,
      outline.w,
      true,
    );
    view.setFloat32(
      off + CHROME_COMPONENT_SET_OUTLINE_OFFSETS.h,
      outline.h,
      true,
    );
    off += CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE;
  }

  // -- Auto Layout marks (last no-blob group) ----------------------------
  for (const mark of state.autoLayoutMarks) {
    const offsets = CHROME_AUTO_LAYOUT_MARK_OFFSETS;
    const coordinates = [
      [offsets.x1, offsets.y1],
      [offsets.x2, offsets.y2],
      [offsets.x3, offsets.y3],
      [offsets.x4, offsets.y4],
    ] as const;
    for (const [index, point] of mark.points.entries()) {
      const pair = coordinates[index]!;
      view.setFloat32(off + pair[0], point.x, true);
      view.setFloat32(off + pair[1], point.y, true);
    }
    view.setUint32(off + offsets.color, mark.color >>> 0, true);
    view.setUint8(off + offsets.kind, CHROME_AUTO_LAYOUT_MARK_KINDS[mark.kind]);
    view.setUint8(
      off + offsets.state,
      CHROME_AUTO_LAYOUT_MARK_STATES[mark.state],
    );
    off += CHROME_AUTO_LAYOUT_MARK_RECORD_SIZE;
  }

  for (const reveal of state.sceneReveals ?? []) {
    view.setUint32(off + CHROME_SCENE_REVEAL_OFFSETS.id, reveal.id, true);
    view.setFloat32(off + CHROME_SCENE_REVEAL_OFFSETS.clip, reveal.clip, true);
    view.setFloat32(
      off + CHROME_SCENE_REVEAL_OFFSETS.opacity,
      reveal.opacity,
      true,
    );
    off += CHROME_SCENE_REVEAL_RECORD_SIZE;
  }

  off = encodeAnimationInstances(view, off, state.animations ?? []);
  if (growthSize) off = writeFrameGrowth(view, off, state);

  // `blobOff` is now at the end of the buffer (= start + measureChrome).
  void start;
  return blobOff;
}

/** The record lists that grow with the document, the gesture or the company. */
const CHROME_LISTS = [
  'selection',
  'snapLines',
  'labels',
  'cursors',
  'cornerHandles',
  'pathVertices',
  'measureLines',
  'remoteSelections',
  'penGuides',
  'layoutGrids',
  'autoLayoutMarks',
] as const satisfies readonly (keyof FlatChromeState)[];

export type ChromeList = (typeof CHROME_LISTS)[number];

/** Told about a list that was longer than a chrome buffer carries. */
export type ChromeOverflow = (list: ChromeList, length: number) => void;

/**
 * `state` with no list longer than its count can say. The chrome is encoded
 * before the frame is drawn, so refusing a long list would stop the picture
 * under it and keep a file from opening: the marks past the limit are left out.
 */
function carriedChrome(
  state: FlatChromeState,
  onOverflow?: ChromeOverflow,
): FlatChromeState {
  let carried = state;
  for (const list of CHROME_LISTS) {
    const { length } = state[list];
    if (length <= MAX_CHROME_RECORDS) continue;
    carried = { ...carried, [list]: state[list].slice(0, MAX_CHROME_RECORDS) };
    onOverflow?.(list, length);
  }
  return carried;
}

/** Allocate + encode a chrome buffer for `chrome`, returning the bytes. */
export function serializeChrome(
  chrome: FlatChromeState,
  textBytes: ChromeTextBytes = encodeTextBytes,
  onOverflow?: ChromeOverflow,
): Uint8Array {
  const state = carriedChrome(chrome, onOverflow);
  const carriedText: ChromeTextBytes = (text) => {
    const bytes = textBytes(text);
    // A name's length is a u16 too, and UTF-8 takes up to three bytes a unit.
    return bytes.length <= 0xffff
      ? bytes
      : textBytes(text.slice(0, 0xffff / 3));
  };
  const growthSize = frameGrowthSize(state);
  const size = measureChrome(state, carriedText, growthSize);
  const buf = new ArrayBuffer(size);
  const view = new DataView(buf);
  const end = encodeChrome(view, 0, state, carriedText, growthSize);
  if (end !== size) {
    throw new Error(`chrome encode wrote ${end} bytes, expected ${size}`);
  }
  return new Uint8Array(buf);
}

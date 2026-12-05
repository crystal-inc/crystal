import {
  getIntersectionArea,
  SpatialIndex,
  type Bounds,
  type ViewportState,
  type WorldTransformCache,
} from '@repo/engine/geometry';
import {
  getDisplayConfig,
  getParentingConfig,
  type BaseNode,
} from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { PresenceProvider } from '../../core/PresenceProvider';
import { createEffectiveTransformFrame } from '../../core/effectiveTransform';
import { effectiveWorldBox } from './effectiveWorldBox';
import {
  GRAB_HIT_PADDING,
  CONTAINER_LABEL_GAP_PX,
  CONTAINER_LABEL_HOVER_ALPHA,
  CONTAINER_LABEL_LINE_BOX_EM,
  SECTION_LABEL_PILL_PAD_X_PX,
  SECTION_LABEL_PILL_PAD_Y_PX,
  SECTION_LABEL_PILL_RADIUS_PX,
} from '../../config';
import {
  boxLabelBounds,
  projectBoxLabelPlacement,
  resolveBoxLabelPlacement,
  type BoxLabelBounds,
  type BoxLabelPlacement,
  type BoxLabelPlacementRequest,
} from './boxLabelPlacement';
import {
  resolveNodeInteractionColor,
  type NodeInteractionColors,
} from './componentAccent';
import { graphemeBoundaries } from '../../shapes/text/graphemeBoundaries';
import {
  CONTAINER_LABEL_STATUS_CONTROL_SIZE_PX,
  CONTAINER_WORKING_INDICATOR_GAP_PX,
  CONTAINER_WORKING_INDICATOR_SIZE_PX,
  containerLabelAccessoryPlacement,
  type ContainerWorkingIndicator,
  type ContainerLabelStatus,
} from './containerLabelPresentation';

interface GraphShim {
  getParent(id: string): BaseNode | null;
}

/**
 * What a container's name asks the shared placement model for: the visual top,
 * start-aligned, the existing outside gap.
 *
 * It is exported because the selection size badge is defined as sitting on the
 * edge OPPOSITE this one. Reading the side from here is what makes that a fact
 * about one placement rather than two constants that have to be kept level.
 */
export const CONTAINER_NAME_PLACEMENT: BoxLabelPlacementRequest = {
  side: 'top',
  align: 'start',
  gapPx: CONTAINER_LABEL_GAP_PX,
};

/**
 * The one ellipsis a truncated label ends in. Exported because the visibility
 * gate is stated in terms of it — a label is drawn exactly when its edge can
 * hold at least this — and two spellings of it would let the gate and the
 * truncation disagree about what "fits" means.
 */
export const LABEL_ELLIPSIS = '…';

/**
 * Binary-search the longest prefix of `text` whose width (via `measure`)
 * plus the ellipsis fits within `maxWidth`. Returns the original text when
 * it fits with slack (strictly less than `maxWidth`), or just the ellipsis
 * when not even one character fits.
 *
 * The strict-`<` early-return is deliberate: at exact-equal screen-pixel
 * widths sub-pixel rendering can clip; truncating there is the safer choice.
 */
export function truncateToWidth(
  text: string,
  maxWidth: number,
  measure: (s: string) => number,
  ellipsis = LABEL_ELLIPSIS,
): string {
  if (measure(text) < maxWidth) return text;

  const ellipsisWidth = measure(ellipsis);
  if (ellipsisWidth > maxWidth) return ellipsis;

  const boundaries = [...graphemeBoundaries(text), text.length];
  let lo = 0;
  let hi = boundaries.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (measure(text.slice(0, boundaries[mid])) + ellipsisWidth <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return text.slice(0, boundaries[lo]) + ellipsis;
}

/**
 * Returns true when this node should receive a container label.
 * Eligible: a boxed container (frame / section / component-set), visible, and
 * not nested inside a parent that suppresses child container labels (frame as
 * parent hides; section as parent shows). The frame-hides-children rule
 * subsumes the "variant hidden, component-set shown" case since a component
 * set is itself a frame.
 *
 * Box-less containers (groups) are excluded: they have no persistent box for a
 * label to anchor to, so — like Figma groups — they show none. Gated on the
 * generic `display.showsContainerLabel` flag, which is false ONLY for the group
 * family (frame / section / componentSet keep the default true), so this stays
 * data-driven with no `node.type ===` branch. The flag is a pure DISPLAY
 * concern — decoupled from whether the node scales its children
 * (`parenting.constrainsChildren`).
 */
export function eligibleForLabel(node: BaseNode, graph: GraphShim): boolean {
  return (
    structurallyEligibleForLabel(node, graph) &&
    node.components.appearance.visible !== false
  );
}

/**
 * The part of {@link eligibleForLabel} a node's TYPE and its parent's type
 * decide — everything but visibility. Resolving a component instance's root
 * keeps its type and its parent, so this answers the same for a concrete node
 * and for its resolved instance root: a caller can ask it first and resolve
 * only the nodes it admits.
 */
export function structurallyEligibleForLabel(
  node: BaseNode,
  graph: GraphShim,
): boolean {
  if (!getParentingConfig(node).acceptsChildren) return false;
  if (!getDisplayConfig(node).showsContainerLabel) return false;

  const parent = graph.getParent(node.id);
  if (parent && getDisplayConfig(parent).hidesChildContainerLabels)
    return false;

  return true;
}

/**
 * Measured screen-space extent of a rendered label. The width drives ellipsis
 * truncation + collision; the height is the second axis of the collision AABB.
 * The consumer supplies an offscreen-canvas `measureText` implementation; this
 * single layout pass owns truncation and collision decisions.
 */
export interface LabelMeasure {
  width: number;
  height: number;
}

/** Family palettes for idle and interactive label states (24-bit `0xRRGGBB`). */
export type ContainerLabelColors = NodeInteractionColors;

/** The theme's name tag: fill and hairline (`0xRRGGBBAA`), idle ink (`0xRRGGBB`). */
export interface ContainerLabelPillTheme {
  background: number;
  border: number;
  ink: number;
}

/** A laid-out name's tag, as the chrome wire carries it (CSS px, `0xRRGGBBAA`). */
export interface ContainerLabelPill {
  background: number;
  border: number;
  padXPx: number;
  padYPx: number;
  radiusPx: number;
}

/** A single eligible container label, fully laid out and surviving collision. */
export interface LaidOutContainerLabel {
  nodeId: string;
  /** Already-ellipsized text (the final string to draw). */
  text: string;
  /**
   * The resolved WORLD placement — the anchor, readable tangent and outward
   * normal the chrome wire carries to the renderer.
   */
  placement: BoxLabelPlacement;
  /**
   * The same placement's screen footprint at the laid-out viewport: the oriented
   * quad the name occupies and its AABB. Collision compares the AABB and the
   * click target is the quad, both built from `placement` — the same placement
   * render-core projects and paints from, so all three sit on one edge, at one
   * anchor, at one angle. They can still differ by a pixel or two of HEIGHT,
   * because this footprint is measured with a canvas ink box and the renderer
   * draws from the font's line box; see `boxLabelPlacement`'s header for that
   * seam and where it closes.
   */
  bounds: BoxLabelBounds;
  /** Font size in CSS px (per the node's `getDisplayConfig`). */
  fontSize: number;
  /** Resolved 24-bit `0xRRGGBB` fill color. */
  color: number;
  /** The name's tag (a section), or `null` for plain glyphs. */
  pill: ContainerLabelPill | null;
  selected: boolean;
  hovered: boolean;
  workingIndicator?: ContainerWorkingIndicator;
  statusControl?: ContainerLabelStatus;
}

export interface LayoutContainerLabelsInputs {
  graph: SceneGraphLike;
  presence: PresenceProvider;
  worldTransformCache: WorldTransformCache;
  viewport: ViewportState;
  selectedIds: ReadonlySet<string>;
  hoveredId: string | null;
  workingFrameIds?: ReadonlySet<string>;
  statusIds?: ReadonlySet<string>;
  /** These controls keep the trailing slot even when the name needs all its space. */
  persistentStatusIds?: ReadonlySet<string>;
  workingStatusIds?: ReadonlySet<string>;
  excludedIds?: ReadonlySet<string>;
  colors: ContainerLabelColors;
  /** The theme's tag for containers whose name is drawn as a pill. */
  pill: ContainerLabelPillTheme;
  /** Measure the rendered extent of `text` at `fontSize` (CSS px). */
  measure: (text: string, fontSize: number) => LabelMeasure;
  /**
   * The screen rectangle to cover in CSS pixels. Names outside it are laid
   * out only when they can participate in an earlier collision influencing
   * a name in the window.
   */
  window?: { x: number; y: number; width: number; height: number };
}

export interface PreparedContainerLabel {
  readonly id: string;
  readonly node: BaseNode;
  readonly placement: BoxLabelPlacement;
  readonly area: number;
}

/** World-space source data; independent of viewport, selection and theme. */
export function prepareContainerLabels(
  inputs: Pick<
    LayoutContainerLabelsInputs,
    'graph' | 'presence' | 'worldTransformCache'
  >,
): readonly PreparedContainerLabel[] {
  const { graph, presence, worldTransformCache } = inputs;

  // Phase 1: collect eligible nodes + their resolved placements, sorted by node
  // area so the collision pass keeps the largest container's label and hides
  // smaller ones.
  const pending: PreparedContainerLabel[] = [];
  // Measured once and shared: a gesture's live overrides are one snapshot, and
  // reading them per node would let two labels in the same frame disagree about
  // where the drag had got to.
  const transformFrame = createEffectiveTransformFrame(
    presence.getLocalPresence(),
  );
  for (const [id, node] of graph.getAllNodes()) {
    if (!eligibleForLabel(node, graph)) continue;
    const box = effectiveWorldBox(
      graph,
      worldTransformCache,
      presence,
      id,
      transformFrame,
    );
    if (box === null) continue;
    const placement = resolveBoxLabelPlacement(box, CONTAINER_NAME_PLACEMENT);
    // A box with no eligible edge — collapsed, or non-finite — has nowhere to
    // hang a name.
    if (placement === null) continue;
    pending.push({ id, node, placement, area: box.width * box.height });
  }
  pending.sort((a, b) => b.area - a.area);

  return pending;
}

/** Room for a label's own height and its gap off the edge it hangs from. */
const LABEL_WINDOW_SLACK_PX = 64;

function fitLabelToEdge(
  name: string,
  fontSize: number,
  budget: number,
  measure: LayoutContainerLabelsInputs['measure'],
): string {
  if (budget <= 0 || !name.trim()) return '';
  if (budget >= measure(LABEL_ELLIPSIS, fontSize).width)
    return truncateToWidth(name, budget, (s) => measure(s, fontSize).width);
  return measure(name, fontSize).width <= budget ? name : '';
}

/**
 * Collision winners depend on higher-priority names, including chains that
 * extend beyond the window. Walk priorities backwards to collect everything
 * that can influence the window before measuring any text. The bounding
 * rectangle may admit extra labels between two relevant footprints.
 */
function windowCandidates(
  ordered: readonly PreparedContainerLabel[],
  inputs: LayoutContainerLabelsInputs,
  window: Bounds,
  workingIds: ReadonlySet<string> | undefined,
): PreparedContainerLabel[] {
  const padding = Math.SQRT2 * GRAB_HIT_PADDING;
  let left = window.x - padding;
  let right = window.x + window.width + padding;
  let top = window.y - padding;
  let bottom = window.y + window.height + padding;
  const relevant: PreparedContainerLabel[] = [];
  for (let i = ordered.length - 1; i >= 0; i--) {
    const label = ordered[i]!;
    const screen = projectBoxLabelPlacement(label.placement, inputs.viewport);
    const { anchor, tangent, edgeLengthPx } = screen;
    // A container name is start-aligned. Both the truncated name and any
    // working indicator lie along this segment, offset by the label height.
    const endX = anchor.x + tangent.x * edgeLengthPx;
    const endY = anchor.y + tangent.y * edgeLengthPx;
    let xMin = Math.min(anchor.x, endX) - LABEL_WINDOW_SLACK_PX;
    let xMax = Math.max(anchor.x, endX) + LABEL_WINDOW_SLACK_PX;
    let yMin = Math.min(anchor.y, endY) - LABEL_WINDOW_SLACK_PX;
    let yMax = Math.max(anchor.y, endY) + LABEL_WINDOW_SLACK_PX;
    if (xMax < left || xMin > right || yMax < top || yMin > bottom) continue;
    if (
      !workingIds?.has(label.id) &&
      !inputs.statusIds?.has(label.id) &&
      (xMin < left || xMax > right || yMin < top || yMax > bottom)
    ) {
      // An ordinary name has the same footprint whichever other names were
      // placed. Extend the search by its measured footprint only. Extending
      // by frame edges would pull in an entire row of adjacent wide frames.
      const display = getDisplayConfig(label.node);
      const size = display.containerLabelFontSizePx;
      const pill = display.containerLabelStyle === 'pill';
      const padX = pill ? 2 * SECTION_LABEL_PILL_PAD_X_PX : 0;
      const name = fitLabelToEdge(label.node.name, size, edgeLengthPx - padX, inputs.measure);
      if (!name) continue;
      const measured = inputs.measure(name, size);
      const { aabb } = boxLabelBounds(screen, {
        width: measured.width + padX,
        height: pill
          ? size * CONTAINER_LABEL_LINE_BOX_EM + 2 * SECTION_LABEL_PILL_PAD_Y_PX
          : measured.height,
      });
      xMin = aabb.x;
      xMax = aabb.x + aabb.width;
      yMin = aabb.y;
      yMax = aabb.y + aabb.height;
      if (xMax < left || xMin > right || yMax < top || yMin > bottom) continue;
    }
    relevant.push(label);
    left = Math.min(left, xMin);
    right = Math.max(right, xMax);
    top = Math.min(top, yMin);
    bottom = Math.max(bottom, yMax);
  }
  return relevant.reverse();
}

/**
 * How interaction paints one label: whether it reads as selected or hovered,
 * and the colour that follows. The collision pass owns selection priority.
 */
function labelInteraction(
  id: string,
  node: BaseNode,
  hasPill: boolean,
  {
    graph,
    selectedIds,
    hoveredId,
    colors,
    pill,
  }: Pick<
    LayoutContainerLabelsInputs,
    'graph' | 'selectedIds' | 'hoveredId' | 'colors' | 'pill'
  >,
): { selected: boolean; hovered: boolean; color: number } {
  // A selected container carries its descendants, including their labels.
  const selected =
    selectedIds.has(id) ||
    graph.getAncestors(id).some((ancestor) => selectedIds.has(ancestor.id));
  const hovered = hoveredId === id;
  const resolved = resolveNodeInteractionColor(
    graph,
    node,
    selected || hovered,
    colors,
  );
  return {
    selected,
    hovered,
    // An idle tag reads in its own ink; interaction keeps the shared accent.
    color: hasPill && resolved === colors.ordinary.idle ? pill.ink : resolved,
  };
}

/**
 * Re-resolve interaction paint when selection priority within the candidates is
 * unchanged. Hover affects both the name and the working indicator's opacity.
 */
export function restyleContainerLabels(
  laid: readonly LaidOutContainerLabel[],
  inputs: Pick<
    LayoutContainerLabelsInputs,
    'graph' | 'selectedIds' | 'hoveredId' | 'colors' | 'pill'
  >,
): LaidOutContainerLabel[] {
  return laid.map((label) => {
    const node = inputs.graph.getNode(label.nodeId);
    if (!node) return label;
    const next = labelInteraction(
      label.nodeId,
      node,
      label.pill !== null,
      inputs,
    );
    return next.selected === label.selected &&
      next.hovered === label.hovered &&
      next.color === label.color
      ? label
      : {
          ...label,
          ...next,
          ...(label.workingIndicator && {
            workingIndicator: {
              ...label.workingIndicator,
              opacity:
                next.hovered && !next.selected
                  ? CONTAINER_LABEL_HOVER_ALPHA
                  : 1,
            },
          }),
        };
  });
}

/**
 * The single container-label layout pass used by `collectContainerLabelsChrome`.
 * Walks every eligible node, resolves where its name sits through the shared
 * placement model, resolves its colour, truncates the name to the chosen edge
 * with an ellipsis (hiding only where not even the ellipsis fits), then places
 * the survivors in working, selected, and idle order. Within each group,
 * larger containers get the space first.
 *
 * EVERY BOX HERE IS THE COMPLETE EFFECTIVE AFFINE — `effectiveWorldBox`, the
 * same projection `selectionScopeBoxes` measures a selection with. Rebuilding it
 * from `getEffectiveWorldTransform` plus the local size is right until an
 * ancestry composes an axis SCALE, which nesting shears does and which that
 * projection does not carry. MEASURED on a frame under two sheared ancestors:
 * the real box is 261 × 148 where the rebuilt one says 200 × 100, and its origin
 * is some forty units away — so the name would be anchored off the corner it is
 * meant to sit on and truncated against an edge length the frame does not have.
 *
 * It would NOT have put the name and its size badge on non-opposite edges,
 * though it looks at first as if it must: the edge contest reads only the
 * DIRECTIONS of the four edges, and both derivations report the same rotation
 * and the same shear (34.991° / 73.693° in that measurement) — it is the size
 * and the position they disagree about. So this is one box for the honest reason
 * rather than the dramatic one: the smaller box is simply the wrong box to hang
 * a label off.
 *
 * Pure: no engine/renderer state beyond the injected inputs. The `measure`
 * callback is the only side-channel; it supplies text metrics while the
 * eligibility, placement, ellipsis, and collision logic lives here once.
 */
export function layoutContainerLabels(
  inputs: LayoutContainerLabelsInputs,
): LaidOutContainerLabel[] {
  return layoutPreparedContainerLabels(prepareContainerLabels(inputs), inputs);
}

export function layoutPreparedContainerLabels(
  pending: readonly PreparedContainerLabel[],
  inputs: LayoutContainerLabelsInputs,
): LaidOutContainerLabel[] {
  const {
    graph,
    viewport,
    measure,
    window,
    selectedIds,
    workingFrameIds,
    statusIds,
    persistentStatusIds,
    workingStatusIds,
    excludedIds,
  } = inputs;
  const pillTheme = inputs.pill;
  // Phase 2: per label, resolve color + truncate + collision-check.
  //
  // The collision check asks "does this box overlap anything already placed",
  // which is a spatial query, and it used to answer it by scanning every placed
  // box. That is quadratic in the labels that SURVIVE, so a document whose
  // frames are spread out — the ordinary case, since overlapping frames are what
  // suppresses labels in the first place — paid worst-case cost. MEASURED
  // against a scan, on a scene of that shape: 1.2 ms of a 2.2 ms pass at 100
  // labels, 3.7 of 9.4 at 500, and 14.4 of 24.3 at 1000. The whole pass re-runs
  // on every frame of a drag, so that is a per-frame tax on a 16.6 ms budget.
  //
  // An R-tree answers the same question in log time. It is a PRE-FILTER only:
  // rbush counts a shared edge as an intersection and the rule here does not, so
  // every candidate it returns is still measured by `getIntersectionArea`. The
  // survivors, and their order, are therefore identical to the scan's.
  const placedIndex = new SpatialIndex();
  const placedAABBs = new Map<string, Bounds>();
  const out: LaidOutContainerLabel[] = [];

  let workingIds = workingFrameIds;
  if (workingStatusIds?.size) {
    const resolvedWorkingIds = new Set(workingFrameIds);
    // An explicitly targeted object owns the animation for its branch.
    for (const id of workingStatusIds) {
      for (const ancestor of graph.getAncestors(id))
        resolvedWorkingIds.delete(ancestor.id);
    }
    for (const id of workingStatusIds) resolvedWorkingIds.add(id);
    workingIds = resolvedWorkingIds;
  }
  let ordered = pending;
  if (workingIds?.size || selectedIds.size) {
    const working: PreparedContainerLabel[] = [];
    const selected: PreparedContainerLabel[] = [];
    const idle: PreparedContainerLabel[] = [];
    for (const label of pending) {
      const group = workingIds?.has(label.id)
        ? working
        : selectedIds.has(label.id)
          ? selected
          : idle;
      group.push(label);
    }
    ordered = working.concat(selected, idle);
  }
  const overlaps = (aabb: Bounds) =>
    placedIndex
      .search(aabb)
      .some(
        (placedId) => getIntersectionArea(aabb, placedAABBs.get(placedId)!) > 0,
      );
  const reserve = (key: string, aabb: Bounds) => {
    placedIndex.insert(key, aabb);
    placedAABBs.set(key, aabb);
  };

  const candidates = window
    ? windowCandidates(ordered, inputs, window, workingIds)
    : ordered;
  for (const { id, node, placement } of candidates) {
    if (excludedIds?.has(id)) continue;
    const screen = projectBoxLabelPlacement(placement, viewport);
    const display = getDisplayConfig(node);
    const fontSize = display.containerLabelFontSizePx;
    const pill: ContainerLabelPill | null =
      display.containerLabelStyle === 'pill'
        ? {
            background: pillTheme.background,
            border: pillTheme.border,
            padXPx: SECTION_LABEL_PILL_PAD_X_PX,
            padYPx: SECTION_LABEL_PILL_PAD_Y_PX,
            radiusPx: SECTION_LABEL_PILL_RADIUS_PX,
          }
        : null;
    const working = workingIds?.has(id) ?? false;
    const name = node.name.trim() ? node.name : '';
    const ellipsisWidth = name ? measure(LABEL_ELLIPSIS, fontSize).width : 0;
    const nameBudget = screen.edgeLengthPx - (pill ? 2 * pill.padXPx : 0);
    const statusSize = CONTAINER_LABEL_STATUS_CONTROL_SIZE_PX;
    const hasStatusControl =
      statusIds?.has(id) &&
      screen.edgeLengthPx >= statusSize &&
      (persistentStatusIds?.has(id) ||
        working ||
        !name ||
        nameBudget - statusSize - CONTAINER_WORKING_INDICATOR_GAP_PX >=
          ellipsisWidth);
    const accessorySize = hasStatusControl
      ? statusSize
      : CONTAINER_WORKING_INDICATOR_SIZE_PX;
    const lineHeight = pill
      ? fontSize * CONTAINER_LABEL_LINE_BOX_EM + 2 * pill.padYPx
      : fontSize;
    const candidateAccessory =
      (working || hasStatusControl) && screen.edgeLengthPx >= accessorySize
        ? containerLabelAccessoryPlacement(
            {
              placement: screen,
              worldPlacement: placement,
              bounds: boxLabelBounds(screen, { width: 0, height: lineHeight }),
              opacity: 1,
            },
            accessorySize,
          )
        : undefined;
    const accessory =
      candidateAccessory && !overlaps(candidateAccessory.bounds.aabb)
        ? candidateAccessory
        : undefined;
    const textBudget =
      nameBudget -
      (accessory ? accessorySize + CONTAINER_WORKING_INDICATOR_GAP_PX : 0);

    // A name is drawn whenever its edge can hold at least an ellipsis, and
    // TRUNCATED to that edge otherwise. It is never hidden for being short.
    //
    // The alternative — a fixed minimum, which this used to be — reads fine on
    // an upright frame and badly on a turned one: the budget is the edge the
    // name RUNS ALONG, so a 900 × 10 banner turned past 45° presents its
    // 10-unit side and would lose its name for half of every turn. Losing it is
    // the wrong answer, because the label is not a caption. It is the canvas
    // handle for selecting the frame, and in the tools this follows it is the
    // canvas route to renaming one too; a frame that cannot be named from the
    // canvas because of its rotation is a frame that has lost a control.
    //
    let text = fitLabelToEdge(name, fontSize, textBudget, measure);
    if (!text && !accessory) continue;
    const final = text
      ? measure(text, fontSize)
      : { width: 0, height: fontSize };
    // A tag's footprint is the padded line box render-core fills, not the ink.
    const bounds = boxLabelBounds(
      screen,
      pill && text
        ? {
            width: final.width + 2 * pill.padXPx,
            height: lineHeight,
          }
        : final,
    );

    // Touching edges do not collide — `getIntersectionArea` is zero unless the
    // overlap has area, which is the rule the hand-written comparison it
    // replaces was stating the long way round.
    //
    // Only PLACED labels are in the index, so a name already dropped cannot go
    // on to drop a third.
    if (text && overlaps(bounds.aabb)) text = '';
    if (!text && !accessory) continue;
    const {
      selected: isSelected,
      hovered: isHovered,
      color,
    } = labelInteraction(id, node, pill !== null, inputs);
    if (text) reserve(`name:${id}`, bounds.aabb);
    if (accessory) reserve(`accessory:${id}`, accessory.bounds.aabb);

    out.push({
      nodeId: id,
      text,
      placement,
      bounds,
      fontSize,
      color,
      pill,
      selected: isSelected,
      hovered: isHovered,
      ...(accessory &&
        (hasStatusControl
          ? { statusControl: { ...accessory, working } }
          : {
              workingIndicator:
                isHovered && !isSelected
                  ? { ...accessory, opacity: CONTAINER_LABEL_HOVER_ALPHA }
                  : accessory,
            })),
    });
  }

  return out;
}

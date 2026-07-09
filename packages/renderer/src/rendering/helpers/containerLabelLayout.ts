import {
  getRotatedCornersWorld,
  type ViewportState,
  type WorldTransformCache,
} from '@repo/engine/geometry';
import {
  getDisplayConfig,
  getParentingConfig,
  hasComponent,
  type BaseNode,
} from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { PresenceProvider } from '../../core/PresenceProvider';
import { getEffectiveLocalSize, getEffectiveWorldTransform } from '../../core/effectiveTransform';
import { CONTAINER_LABEL_GAP_PX, CONTAINER_LABEL_MIN_WIDTH_PX } from '../../config';

interface GraphShim {
  getParent(id: string): BaseNode | null;
}

export interface LabelAnchor {
  x: number;
  y: number;
  maxWidth: number;
}

/**
 * Compute the screen-space anchor point for a container label.
 * Anchor is at the rotated top-left corner of the frame, projected to screen,
 * then lifted by `gapPx` in screen-space y.
 */
export function computeContainerLabelLayout(
  worldX: number,
  worldY: number,
  width: number,
  height: number,
  rotationDeg: number,
  viewport: ViewportState,
  gapPx: number,
): LabelAnchor {
  const corners = getRotatedCornersWorld(worldX, worldY, width, height, rotationDeg);
  const tl = corners[0]!;
  return {
    x: tl.x * viewport.scale + viewport.x,
    y: tl.y * viewport.scale + viewport.y - gapPx,
    maxWidth: width * viewport.scale,
  };
}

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
  ellipsis = '…',
): string {
  if (measure(text) < maxWidth) return text;

  const ellipsisWidth = measure(ellipsis);
  if (ellipsisWidth > maxWidth) return ellipsis;

  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (measure(text.slice(0, mid)) + ellipsisWidth <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return text.slice(0, lo) + ellipsis;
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
 * (`parenting.constrainsChildren`), which it formerly piggy-backed on.
 */
export function eligibleForLabel(node: BaseNode, graph: GraphShim): boolean {
  if (!getParentingConfig(node).acceptsChildren) return false;
  if (!getDisplayConfig(node).showsContainerLabel) return false;
  if (node.components.appearance.visible === false) return false;

  const parent = graph.getParent(node.id);
  if (parent && getDisplayConfig(parent).hidesChildContainerLabels) return false;

  return true;
}

/**
 * Measured screen-space extent of a rendered label. The width drives ellipsis
 * truncation + collision; the height is the second axis of the collision AABB.
 * The two consumers supply different measurers — the live PixiJS renderer reads
 * its `Text` instance's `width`/`height`; the engine-drawn chrome collect helper
 * uses an offscreen canvas `measureText` (matching the legacy behaviour) — but
 * both feed THIS one layout pass so they can't drift.
 */
export interface LabelMeasure {
  width: number;
  height: number;
}

/** The theme-driven colors a label can take (PixiJS 24-bit fills). */
export interface ContainerLabelColors {
  /** The idle gray (theme-default) label color. */
  default: number;
  /** Selection accent — used when the node is selected or hovered. */
  selection: number;
  /** Component accent (purple) — used when the node is a component/component-set. */
  component: number;
}

/** A single eligible container label, fully laid out and surviving collision. */
export interface LaidOutContainerLabel {
  nodeId: string;
  /** Already-ellipsized text (the final string to draw). */
  text: string;
  /** Screen-space anchor (bottom-left of the text, lifted above the box). */
  anchorX: number;
  anchorY: number;
  /** Measured screen-space size of the (ellipsized) text. */
  screenWidth: number;
  screenHeight: number;
  /** World box (top-left + size + rotation in DEGREES) — drives the chrome wire. */
  world: { x: number; y: number; width: number; height: number; rotationDeg: number };
  /** Font size in CSS px (per the node's `getDisplayConfig`). */
  fontSize: number;
  /** Resolved PixiJS 24-bit fill color. */
  color: number;
  selected: boolean;
  hovered: boolean;
}

export interface LayoutContainerLabelsInputs {
  graph: SceneGraphLike;
  presence: PresenceProvider;
  worldTransformCache: WorldTransformCache;
  viewport: ViewportState;
  selectedIds: Set<string>;
  hoveredId: string | null;
  colors: ContainerLabelColors;
  /** Measure the rendered extent of `text` at `fontSize` (CSS px). */
  measure: (text: string, fontSize: number) => LabelMeasure;
}

/**
 * The single container-label layout pass shared by the live PixiJS
 * `ContainerLabelRenderer` and the engine-drawn `collectContainerLabelsChrome`.
 * Walks every eligible node, computes its screen anchor (presence-aware world
 * transform → screen), resolves its color, truncates the name to fit the box
 * width with an ellipsis (hiding labels narrower than the min), then places the
 * survivors largest-NODE-area-first and drops any whose AABB overlaps an
 * already-placed one. Returns the ordered surviving labels (largest first).
 *
 * Pure: no engine/renderer state beyond the injected inputs. The `measure`
 * callback is the only side-channel — both consumers feed it their own text
 * metrics (Pixi `Text` vs canvas `measureText`), so the ellipsis decision is
 * theirs but the eligibility/anchor/collision logic lives here once.
 */
export function layoutContainerLabels(
  inputs: LayoutContainerLabelsInputs,
): LaidOutContainerLabel[] {
  const { graph, presence, worldTransformCache, viewport, selectedIds, hoveredId, colors, measure } =
    inputs;

  // Phase 1: collect eligible nodes + their anchors, sorted by node area so the
  // collision pass keeps the largest container's label and hides smaller ones.
  interface Pending {
    id: string;
    node: BaseNode;
    anchor: LabelAnchor;
    world: LaidOutContainerLabel['world'];
    area: number;
  }
  const pending: Pending[] = [];
  for (const [id, node] of graph.getAllNodes()) {
    if (!eligibleForLabel(node, graph)) continue;
    const world = getEffectiveWorldTransform(graph, worldTransformCache, presence, id);
    const size = getEffectiveLocalSize(graph, presence, id) ?? node.components.transform;
    const anchor = computeContainerLabelLayout(
      world.x,
      world.y,
      size.width,
      size.height,
      world.rotation,
      viewport,
      CONTAINER_LABEL_GAP_PX,
    );
    pending.push({
      id,
      node,
      anchor,
      world: {
        x: world.x,
        y: world.y,
        width: size.width,
        height: size.height,
        rotationDeg: world.rotation,
      },
      area: size.width * size.height,
    });
  }
  pending.sort((a, b) => b.area - a.area);

  // Phase 2: per label, resolve color + truncate + collision-check.
  const placedAABBs: { x: number; y: number; w: number; h: number }[] = [];
  const out: LaidOutContainerLabel[] = [];

  for (const { id, node, anchor, world } of pending) {
    if (anchor.maxWidth < CONTAINER_LABEL_MIN_WIDTH_PX) continue;

    const isSelected = selectedIds.has(id);
    const isHovered = hoveredId === id;
    const isComponent = hasComponent(node, 'component');
    const color = isComponent
      ? colors.component
      : isSelected || isHovered
        ? colors.selection
        : colors.default;
    const fontSize = getDisplayConfig(node).containerLabelFontSizePx;

    // Truncate the name to fit the box width. `truncateToWidth`'s strict-< guard
    // truncates at exact-equal widths (sub-pixel clip safety), matching the
    // legacy `text.width >= maxWidth` check.
    const text = truncateToWidth(
      node.name,
      anchor.maxWidth,
      (s) => measure(s, fontSize).width,
    );
    const final = measure(text, fontSize);

    const aabb = {
      x: anchor.x,
      y: anchor.y - final.height,
      w: final.width,
      h: final.height,
    };
    const collides = placedAABBs.some(
      (b) =>
        !(
          aabb.x + aabb.w <= b.x ||
          b.x + b.w <= aabb.x ||
          aabb.y + aabb.h <= b.y ||
          b.y + b.h <= aabb.y
        ),
    );
    if (collides) continue;
    placedAABBs.push(aabb);

    out.push({
      nodeId: id,
      text,
      anchorX: anchor.x,
      anchorY: anchor.y,
      screenWidth: final.width,
      screenHeight: final.height,
      world,
      fontSize,
      color,
      selected: isSelected,
      hovered: isHovered,
    });
  }

  return out;
}

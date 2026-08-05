/**
 * Walk the current selection + presence overrides into the WORLD-space selection
 * chrome records (`FlatChromeSelection[]` + an optional size-badge label). It
 * reads effective (presence-aware) transforms and the shared `handleMaskForNode`.
 *
 * The wire records carry world boxes (`x,y,w,h,rotation`); render-core projects
 * them to screen at draw time with the SAME viewport the tile blit used, so the
 * chrome can't swim. Constant-px handles + fonts are applied render-side.
 */
import { computeCombinedBounds, getRotatedCornersWorld } from '@repo/engine/geometry';
import type { WorldTransformCache } from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { PresenceProvider } from '../../core/PresenceProvider';
import { getEffectiveLocalSize, getEffectiveWorldTransform } from '../../core/effectiveTransform';
import { ALL_HANDLES_MASK, handleMaskForNode } from '../../rendering/helpers/selectionGeometry';
import { degToRad, type FlatChromeLabel, type FlatChromeSelection } from './encodeChrome';

/** The size-badge font size in CSS px (× dpr render-side). Matches the size label. */
const SIZE_BADGE_FONT_PX = 11;

export interface CollectSelectionChromeInputs {
  selectedIds: Set<string>;
  dropTargetFrameId: string | null;
  graph: SceneGraphLike;
  presence: PresenceProvider;
  worldTransformCache: WorldTransformCache;
  /**
   * The theme selection accent, 0xRRGGBBAA straight (the chrome-wire format).
   * The size badge paints in this accent's RGB, always opaque — its own alpha
   * policy, so the theme's accent alpha (which the selection OUTLINE uses) never
   * fades the badge text.
   */
  selectionColor: number;
}

export interface CollectedSelectionChrome {
  /** Per-node + combined-bbox + drop-target selection records (world boxes). */
  selection: FlatChromeSelection[];
  /** The "W × H" size badge below the (single or combined) selection box. */
  sizeBadge: FlatChromeLabel | null;
}

/**
 * Format the size-badge text as rounded width × height dimensions.
 */
function badgeText(width: number, height: number): string {
  return `${Math.round(width)} × ${Math.round(height)}`;
}

/**
 * Build the "W × H" size-badge label for a world box, in the selection accent.
 * `sizeBadge: true` is what tells render-core to right-align the text to the
 * box's top-RIGHT corner — container name labels anchor at the top-LEFT, so the
 * two sit on opposite ends of the same edge instead of painting over each other.
 */
function sizeBadge(
  box: { x: number; y: number; width: number; height: number },
  selectionColor: number,
): FlatChromeLabel {
  return {
    x: box.x,
    y: box.y,
    w: box.width,
    h: box.height,
    rotation: 0,
    fontSize: SIZE_BADGE_FONT_PX,
    // Accent RGB, forced opaque (the wire color is 0xRRGGBBAA straight).
    color: (((selectionColor >>> 8) << 8) | 0xff) >>> 0,
    selected: true,
    hovered: false,
    sizeBadge: true,
    text: badgeText(box.width, box.height),
  };
}

export function collectSelectionChrome(
  inputs: CollectSelectionChromeInputs,
): CollectedSelectionChrome {
  const { selectedIds, dropTargetFrameId, graph, presence, worldTransformCache, selectionColor } =
    inputs;
  const selection: FlatChromeSelection[] = [];
  let sizeBadge_: FlatChromeLabel | null = null;

  // -- drop target: a handle-less highlight on the frame being dropped into --
  if (dropTargetFrameId) {
    const node = graph.getNode(dropTargetFrameId);
    if (node) {
      const world = getEffectiveWorldTransform(
        graph,
        worldTransformCache,
        presence,
        dropTargetFrameId,
      );
      const size = getEffectiveLocalSize(graph, presence, dropTargetFrameId) ?? node.components.transform;
      selection.push({
        bbox: { x: world.x, y: world.y, w: size.width, h: size.height, rotation: degToRad(world.rotation) },
        isComponent: false,
        isPrimary: false,
        showHandles: false,
        isDropTarget: true,
        handleMask: 0,
      });
    }
  }

  if (selectedIds.size === 1) {
    const id = selectedIds.values().next().value!;
    const node = graph.getNode(id);
    if (node) {
      const size = getEffectiveLocalSize(graph, presence, id) ?? node.components.transform;
      // Zero-dimension nodes have no meaningful selection outline.
      if (size.width !== 0 && size.height !== 0) {
        const world = getEffectiveWorldTransform(graph, worldTransformCache, presence, id);
        selection.push({
          bbox: {
            x: world.x,
            y: world.y,
            w: size.width,
            h: size.height,
            rotation: degToRad(world.rotation),
          },
          isComponent: hasComponent(node, 'component'),
          isPrimary: true,
          showHandles: true,
          isDropTarget: false,
          handleMask: handleMaskForNode(node),
        });
        sizeBadge_ = sizeBadge(
          { x: world.x, y: world.y, width: size.width, height: size.height },
          selectionColor,
        );
      }
    }
  } else if (selectedIds.size > 1) {
    // Per-node light outlines (no handles), then a combined bbox WITH handles.
    // When a gesture is live we accumulate a world AABB from the presence-aware
    // rotated corners; otherwise fall back to the
    // engine's computeCombinedBounds for the committed math.
    const presenceActive = presence.getLocalPresence() !== null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const id of selectedIds) {
      const node = graph.getNode(id);
      if (!node) continue;
      const size = getEffectiveLocalSize(graph, presence, id) ?? node.components.transform;
      const world = getEffectiveWorldTransform(graph, worldTransformCache, presence, id);
      selection.push({
        bbox: { x: world.x, y: world.y, w: size.width, h: size.height, rotation: degToRad(world.rotation) },
        isComponent: hasComponent(node, 'component'),
        isPrimary: false,
        showHandles: false,
        isDropTarget: false,
        handleMask: 0,
      });

      if (presenceActive) {
        for (const c of getRotatedCornersWorld(world.x, world.y, size.width, size.height, world.rotation)) {
          if (c.x < minX) minX = c.x;
          if (c.y < minY) minY = c.y;
          if (c.x > maxX) maxX = c.x;
          if (c.y > maxY) maxY = c.y;
        }
      }
    }

    const bounds = presenceActive
      ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
      : computeCombinedBounds(graph, selectedIds);

    if (Number.isFinite(bounds.x) && Number.isFinite(bounds.y)) {
      selection.push({
        bbox: { x: bounds.x, y: bounds.y, w: bounds.width, h: bounds.height, rotation: 0 },
        isComponent: false,
        isPrimary: true,
        showHandles: true,
        isDropTarget: false,
        handleMask: ALL_HANDLES_MASK,
      });
      sizeBadge_ = sizeBadge(bounds, selectionColor);
    }
  }

  return { selection, sizeBadge: sizeBadge_ };
}

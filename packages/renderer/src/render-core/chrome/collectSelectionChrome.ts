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
 * Build a size-badge label anchored just below a world box's bottom edge. Color
 * 0 / fontSize as a marker — render-side decides the actual badge styling; the
 * label record is the transport. `selected: true` so a future render-side
 * styling switch can tell badges from container labels.
 */
function sizeBadge(box: { x: number; y: number; width: number; height: number }): FlatChromeLabel {
  return {
    x: box.x,
    y: box.y,
    w: box.width,
    h: box.height,
    rotation: 0,
    fontSize: SIZE_BADGE_FONT_PX,
    color: 0xffffffff,
    selected: true,
    hovered: false,
    text: badgeText(box.width, box.height),
  };
}

export function collectSelectionChrome(
  inputs: CollectSelectionChromeInputs,
): CollectedSelectionChrome {
  const { selectedIds, dropTargetFrameId, graph, presence, worldTransformCache } = inputs;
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
        bbox: {
          x: world.x,
          y: world.y,
          w: size.width,
          h: size.height,
          rotation: degToRad(world.rotation),
          skew: degToRad(world.skew),
        },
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
            skew: degToRad(world.skew),
          },
          isComponent: hasComponent(node, 'component'),
          isPrimary: true,
          showHandles: true,
          isDropTarget: false,
          handleMask: handleMaskForNode(node),
        });
        sizeBadge_ = sizeBadge({ x: world.x, y: world.y, width: size.width, height: size.height });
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
        bbox: {
          x: world.x,
          y: world.y,
          w: size.width,
          h: size.height,
          rotation: degToRad(world.rotation),
          skew: degToRad(world.skew),
        },
        isComponent: hasComponent(node, 'component'),
        isPrimary: false,
        showHandles: false,
        isDropTarget: false,
        handleMask: 0,
      });

      if (presenceActive) {
        for (const c of getRotatedCornersWorld(
          world.x,
          world.y,
          size.width,
          size.height,
          world.rotation,
          world.skew,
        )) {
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
        bbox: { x: bounds.x, y: bounds.y, w: bounds.width, h: bounds.height, rotation: 0, skew: 0 },
        isComponent: false,
        isPrimary: true,
        showHandles: true,
        isDropTarget: false,
        handleMask: ALL_HANDLES_MASK,
      });
      sizeBadge_ = sizeBadge(bounds);
    }
  }

  return { selection, sizeBadge: sizeBadge_ };
}

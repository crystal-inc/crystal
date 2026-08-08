/**
 * Walk the current selection + presence overrides into the WORLD-space selection
 * chrome records (`FlatChromeSelection[]` + one size badge per box). It reads
 * effective (presence-aware) transforms and the shared `handleMaskForNode`.
 *
 * ONE BOX PER SCOPE. A selection splits into scopes — groups of selected nodes
 * sharing a parent — and each transforms as its own rigid body, so each gets its
 * own box with its own handles (MEASURED, probe R5: the number of boxes equals
 * the number of scopes). `selectionScopeBoxes` owns that measurement, and the
 * interaction's hit geometry rides the same call, so the box the user sees and
 * the box the user can grab cannot drift.
 *
 * The wire records carry world boxes (`x,y,w,h,rotation,skew`); render-core
 * projects them to screen at draw time with the SAME viewport the tile blit
 * used, so the chrome can't swim. Constant-px handles + fonts are applied
 * render-side.
 */
import type { WorldTransformCache } from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { PresenceProvider } from '../../core/PresenceProvider';
import { getEffectiveLocalSize, getEffectiveWorldTransform } from '../../core/effectiveTransform';
import { ALL_HANDLES_MASK, handleMaskForNode } from '../../rendering/helpers/selectionGeometry';
import { selectionScopeBoxes } from '../../rendering/helpers/selectionScopeBoxes';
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
  /** Per-node + per-scope + drop-target selection records (world boxes). */
  selection: FlatChromeSelection[];
  /** One "W × H" size badge per scope box — one box, one badge. */
  sizeBadges: FlatChromeLabel[];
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
  const sizeBadges: FlatChromeLabel[] = [];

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
      const size =
        getEffectiveLocalSize(graph, presence, dropTargetFrameId) ?? node.components.transform;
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

  // -- per-node light outlines (multi-selection only) ------------------------
  // A single selected node IS its scope's box, so outlining it a second time
  // would just double-stroke one rectangle.
  if (selectedIds.size > 1) {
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
    }
  }

  // -- one primary box per scope, each carrying its own handles --------------
  const single = selectedIds.size === 1;
  for (const { scope, box } of selectionScopeBoxes({
    selectedIds,
    graph,
    presence,
    worldTransformCache,
  })) {
    // A zero-dimension single selection has no meaningful outline; the
    // interaction's hit geometry drops it for the same reason.
    if (single && (box.width === 0 || box.height === 0)) continue;

    // The handle SET is a node's own only when the selection IS that node — a
    // text node's auto-resize restricts which edges it may be dragged by, and
    // that restriction belongs to the node, not to a box drawn over several.
    const soleNode = single ? graph.getNode(scope.members[0]!.id) : null;
    selection.push({
      bbox: {
        x: box.x,
        y: box.y,
        w: box.width,
        h: box.height,
        rotation: degToRad(box.rotation),
        skew: degToRad(box.skew),
      },
      isComponent: soleNode ? hasComponent(soleNode, 'component') : false,
      isPrimary: true,
      showHandles: true,
      isDropTarget: false,
      handleMask: soleNode ? handleMaskForNode(soleNode) : ALL_HANDLES_MASK,
    });
    sizeBadges.push(sizeBadge(box));
  }

  return { selection, sizeBadges };
}

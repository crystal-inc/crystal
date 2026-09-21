/**
 * Walk the current selection + presence overrides into the WORLD-space selection
 * chrome records (`FlatChromeSelection[]` + one size badge per box). It reads
 * effective (presence-aware) transforms and the shared `handleMaskForNode`.
 *
 * ONE BOX PER SCOPE. A selection splits into scopes — groups of selected nodes
 * sharing a parent — and each transforms as its own rigid body, so each gets its
 * own box with its own handles. `selectionScopeBoxes` owns that measurement, and
 * the interaction's hit geometry rides the same call, so the box the user sees
 * and the box the user can grab cannot drift.
 *
 * The selection records carry world boxes (`x,y,w,h,rotation,skew`); render-core
 * projects them to screen at draw time with the SAME viewport the tile blit
 * used, so the chrome can't swim. Constant-px handles + fonts are applied
 * render-side.
 *
 * The size badge is NOT one of those boxes. It carries a resolved placement —
 * an anchor on the edge it hangs off, the readable tangent, the outward normal
 * and its gap — because where it goes is a question about the box rather than a
 * copy of it. WHICH edge that is, and why a named box answers it once for both
 * overlays, is stated on `sizeBadge`.
 */
import type { WorldTransformCache } from '@repo/engine/geometry';
import { getSelectionCapabilityVisibility } from '@repo/engine/nodes';
import type { EditTargetContext } from '@repo/engine/nodes';
import type { ResolvedSceneTarget, SceneGraphLike } from '@repo/engine/scene';
import type { PresenceProvider } from '../../core/PresenceProvider';
import { createEffectiveTransformFrame } from '../../core/effectiveTransform';
import {
  resolveBoxLabelPlacement,
  resolveOppositeBoxLabelPlacement,
  type BoxLabelPlacementRequest,
} from '../../rendering/helpers/boxLabelPlacement';
import { scopeUsesComponentAccent } from '../../rendering/helpers/componentAccent';
import {
  CONTAINER_NAME_PLACEMENT,
  eligibleForLabel,
} from '../../rendering/helpers/containerLabelLayout';
import { effectiveWorldBox } from '../../rendering/helpers/effectiveWorldBox';
import type { ChromeWorldBox } from '../../rendering/helpers/selectionGeometry';
import { selectionScopeBoxes } from '../../rendering/helpers/selectionScopeBoxes';
import {
  COMPONENT_SELECTION_COLOR,
  SIZE_BADGE_FONT_PX,
  SIZE_BADGE_GAP_PX,
} from '../../config';
import {
  resolveNodeSelectionAffordances,
  selectionOutlineVisible,
  selectionVisibilityFromCapabilities,
  type SelectionVisibility,
} from '../../selection/selectionAffordances';
import {
  degToRad,
  labelPlacementFields,
  type FlatChromeLabel,
  type FlatChromeSelection,
} from './encodeChrome';

export interface CollectSelectionChromeInputs {
  selectedIds: Set<string>;
  dropTargetFrameId: string | null;
  graph: SceneGraphLike;
  presence: PresenceProvider;
  worldTransformCache: WorldTransformCache;
  /** Theme selection accent in 0xRRGGBBAA straight wire format. */
  selectionColor: number;
  editingNodeId?: string | null;
  hoveredId?: string | null;
  /** Complete semantic selection; scopes use its capability intersection. */
  targetContexts?: readonly EditTargetContext[];
  /** Canonical effective geometry for selected concrete instance roots. */
  resolvedNodeTargets?: ReadonlyMap<string, ResolvedSceneTarget>;
  /** Optional gesture profile layered over node capability visibility. */
  visibility?: SelectionVisibility;
}

export interface CollectedSelectionChrome {
  /** Per-node + per-scope + drop-target selection records (world boxes). */
  selection: FlatChromeSelection[];
  /** One "W × H" size badge per scope box — one box, one badge. */
  sizeBadges: FlatChromeLabel[];
}

/**
 * Per-node outlines are useful for ordinary multi-selection, but become pure
 * overdraw once the selection is dense enough to read as a field. Keep the
 * aggregate scope box at every size and bound the expensive light outlines so
 * a 10k-node marquee does not rebuild, encode, transfer, and draw 10k extra
 * chrome records on every frame.
 */
const MAX_INDIVIDUAL_SELECTION_OUTLINES = 2_000;

function badgeText(width: number, height: number): string {
  return `${Math.round(width)} × ${Math.round(height)}`;
}

/**
 * The "W × H" badge for one scope box, centred outside its bottom.
 *
 * WHICH bottom is the one question here. For a box that also carries a
 * persistent name, "bottom" means the edge OPPOSITE the one the name resolved
 * to, taken from the same single contest — because two independent contests
 * tie at an exact diagonal and both keep the first edge in local order, which
 * would leave the name and the badge on adjacent edges rather than facing each
 * other. A box with no name has nothing to pair with, so it resolves its own
 * visual bottom.
 *
 * The dimensions are the box's OWN width and height, so turning a selection
 * never changes the number it reports.
 */
function sizeBadge(
  box: ChromeWorldBox,
  named: boolean,
  selectionColor: number,
  usesComponentAccent: boolean,
): FlatChromeLabel | null {
  const request: BoxLabelPlacementRequest = {
    side: named ? CONTAINER_NAME_PLACEMENT.side : 'bottom',
    align: 'center',
    gapPx: SIZE_BADGE_GAP_PX,
  };
  const placement = named
    ? resolveOppositeBoxLabelPlacement(box, request)
    : resolveBoxLabelPlacement(box, request);
  if (placement === null) return null;

  // Plain accent text, coloured exactly as the SELECTED container name beside
  // it — the same two palettes and the same active entry, so the pair reads as
  // one annotation rather than a caption and a chip. Purple whenever the
  // selection is component-family, which is the rule the outline already
  // follows; deciding it here rather than on the wire keeps the badge from
  // being the one label whose colour is chosen somewhere else.
  const rgb = usesComponentAccent
    ? COMPONENT_SELECTION_COLOR >>> 8
    : selectionColor >>> 8;

  return {
    ...labelPlacementFields(placement),
    fontSize: SIZE_BADGE_FONT_PX,
    // 24-bit fill → 0xRRGGBBAA straight, opaque. A dimension readout has no
    // hover state to dim for, so the alpha is a constant rather than a policy.
    color: ((rgb << 8) | 0xff) >>> 0,
    text: badgeText(box.width, box.height),
  };
}

export function collectSelectionChrome(
  inputs: CollectSelectionChromeInputs,
): CollectedSelectionChrome {
  const {
    selectedIds,
    dropTargetFrameId,
    graph,
    presence,
    worldTransformCache,
    selectionColor,
    editingNodeId = null,
    hoveredId = null,
    targetContexts,
    resolvedNodeTargets,
    visibility: gestureVisibility,
  } = inputs;
  const selection: FlatChromeSelection[] = [];
  const sizeBadges: FlatChromeLabel[] = [];
  const transformFrame = createEffectiveTransformFrame(
    presence.getLocalPresence(),
  );
  const scopeBoxes = selectionScopeBoxes({
    selectedIds,
    graph,
    presence,
    worldTransformCache,
    transformFrame,
    resolvedNodeTargets,
  });
  const drawsOutlines = selectionOutlineVisible(gestureVisibility);
  const drawsIndividualOutlines =
    drawsOutlines &&
    selectedIds.size > 1 &&
    selectedIds.size <= MAX_INDIVIDUAL_SELECTION_OUTLINES;
  const componentAccentByMember = new Map<string, boolean>();
  for (const { scope } of scopeBoxes) {
    const usesComponentAccent = scopeUsesComponentAccent(
      graph,
      scope.members.map(({ id }) => id),
    );
    const first = scope.members[0];
    if (first) componentAccentByMember.set(first.id, usesComponentAccent);
    if (drawsIndividualOutlines) {
      for (const member of scope.members) {
        componentAccentByMember.set(member.id, usesComponentAccent);
      }
    }
  }

  // -- drop target: a handle-less highlight on the frame being dropped into --
  if (dropTargetFrameId) {
    const node = graph.getNode(dropTargetFrameId);
    if (node) {
      const box = effectiveWorldBox(
        graph,
        worldTransformCache,
        presence,
        dropTargetFrameId,
        transformFrame,
      );
      if (box) {
        selection.push({
          bbox: {
            x: box.x,
            y: box.y,
            w: box.width,
            h: box.height,
            rotation: degToRad(box.rotation),
            skew: degToRad(box.skew),
          },
          usesComponentAccent: false,
          isPrimary: false,
          showHandles: false,
          isDropTarget: true,
          handleMask: 0,
        });
      }
    }
  }

  // Whether the selection is outlined at all belongs to the gesture. It is read
  // here rather than off a scope's affordances because the light outlines below
  // never resolve one — they are per selected id, not per scope.
  //
  // That leaves two readings of one rule, and they cannot disagree WHERE BOTH
  // RUN: the per-scope reading below merges `capabilityVisibility` on top, but
  // that is only ever non-undefined for a SOLE selected node, and the light
  // outlines only run from two selected nodes upward. In the branch where both
  // exist the inputs are the same object, so the definition being shared
  // (`selectionOutlineVisible`, which `resolveSelectionAffordances` also answers
  // from) is enough for the answers to be shared too. A selection cannot come
  // out half drawn.
  //
  // The drop-target highlight above deliberately sits OUTSIDE the rule: that box
  // is not the selection, it is the destination, and a gesture that stops
  // describing what it carries still has to say where it is putting it.
  // -- per-node light outlines (multi-selection only) ------------------------
  // A single selected node IS its scope's box, so outlining it a second time
  // would just double-stroke one rectangle.
  if (drawsIndividualOutlines) {
    for (const id of selectedIds) {
      const node = graph.getNode(id);
      if (!node) continue;
      const box = effectiveWorldBox(
        graph,
        worldTransformCache,
        presence,
        id,
        transformFrame,
      );
      if (!box) continue;
      selection.push({
        bbox: {
          x: box.x,
          y: box.y,
          w: box.width,
          h: box.height,
          rotation: degToRad(box.rotation),
          skew: degToRad(box.skew),
        },
        usesComponentAccent: componentAccentByMember.get(id) ?? false,
        isPrimary: false,
        showHandles: false,
        isDropTarget: false,
        handleMask: 0,
      });
    }
  }

  // -- one primary box per scope, each carrying its own handles --------------
  const single = selectedIds.size === 1;
  for (const { scope, box } of scopeBoxes) {
    // A zero-dimension single selection has no meaningful outline; the
    // interaction's hit geometry drops it for the same reason.
    if (single && (box.width === 0 || box.height === 0)) continue;

    // The handle SET is a node's own only when the selection IS that node — a
    // text node's auto-resize restricts which edges it may be dragged by, and
    // that restriction belongs to the node, not to a box drawn over several.
    const soleNode = single ? graph.getNode(scope.members[0]!.id) : null;
    const capabilityVisibility = soleNode
      ? selectionVisibilityFromCapabilities(
          getSelectionCapabilityVisibility({
            node: soleNode,
            isSelected: true,
            isHovered: hoveredId === soleNode.id,
            isEditing: editingNodeId === soleNode.id,
          }),
        )
      : undefined;
    const affordances = resolveNodeSelectionAffordances(
      graph,
      scope.members.map(({ id }) => id),
      { ...capabilityVisibility, ...gestureVisibility },
      targetContexts,
    );
    if (affordances.outline.visible) {
      selection.push({
        bbox: {
          x: box.x,
          y: box.y,
          w: box.width,
          h: box.height,
          rotation: degToRad(box.rotation),
          skew: degToRad(box.skew),
        },
        usesComponentAccent:
          componentAccentByMember.get(scope.members[0]!.id) ?? false,
        isPrimary: true,
        showHandles: affordances.resize.visible,
        isDropTarget: false,
        handleMask: affordances.resize.handleMask,
      });
    }
    if (affordances.sizeBadge.visible) {
      // A scope that IS one eligible container is the case where the pair has
      // to face each other. Eligibility alone decides it: a name hidden by the
      // LOD gate or dropped by collision is still the edge the badge is not on.
      const named = soleNode ? eligibleForLabel(soleNode, graph) : false;
      const badge = sizeBadge(
        box,
        named,
        selectionColor,
        componentAccentByMember.get(scope.members[0]!.id) ?? false,
      );
      if (badge) sizeBadges.push(badge);
    }
  }

  return { selection, sizeBadges };
}

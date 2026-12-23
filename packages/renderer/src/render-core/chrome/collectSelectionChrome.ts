import type { SelectionWorldSummary } from '../../core/SelectionWorldSummary';
/** One shared transform box and shape contours for selected members. */
import type { HoverContourCache } from './hoverContour';
import { collectHoverChrome } from './collectHoverChrome';
import { selectionUsesAggregateOutline } from './selectionOutlinePolicy';
import { selectionShapeOutline } from './selectionShapeOutline';
import { resolvedTargetHoverChrome } from './collectResolvedTargetChrome';
import type { WorldTransformCache } from '@repo/engine/geometry';
import { getSelectionCapabilityVisibility } from '@repo/engine/nodes';
import type { EditTargetContext } from '@repo/engine/nodes';
import type { ResolvedSceneTarget, SceneGraphLike } from '@repo/engine/scene';
import type { LocalPresenceReader } from '../../core/PresenceProvider';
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
import {
  SEGMENT_ENDPOINT_MASK,
  maskOverlappingCornerHandles,
  rotatedScreenCorners,
  screenBoxFromWorld,
  type ChromeWorldBox,
} from '../../rendering/helpers/selectionGeometry';
import { selectionScopeBoxes } from '../../rendering/helpers/selectionScopeBoxes';
import { resolvedTargetSelectionBox } from '../../selection/resolvedSelectionGeometry';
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
  selectedIds: ReadonlySet<string>;
  /** Screen scale used to decide whether fixed-size corner squares overlap. */
  viewportScale: number;
  /** The theme's selection accent, `0xRRGGBBAA`: the size badge's ink. */
  selectionColor: number;
  contourCache?: HoverContourCache;
  dropTargetFrameId: string | null;
  graph: SceneGraphLike;
  presence: LocalPresenceReader;
  worldTransformCache: WorldTransformCache;
  editingNodeId?: string | null;
  hoveredId?: string | null;
  /** Complete semantic selection; scopes use its capability intersection. */
  targetContexts?: readonly EditTargetContext[];
  /** Canonical effective geometry for selected concrete instance roots. */
  resolvedNodeTargets?: ReadonlyMap<string, ResolvedSceneTarget>;
  /** Optional gesture profile layered over node capability visibility. */
  visibility?: SelectionVisibility;
  /** Owner may capture the same fixed-size world measurement, not its scopes. */
  captureWorldSummary?: (value: SelectionWorldSummary) => void;
  /** One owner-captured immutable presence frame, when supplied. */
  transformFrame?: ReturnType<typeof createEffectiveTransformFrame>;
}

export interface CollectedSelectionChrome {
  /** Member contours + shared box + drop-target selection records (world boxes). */
  selection: FlatChromeSelection[];
  /** One "W × H" badge for the shared selection box. */
  sizeBadges: FlatChromeLabel[];
}

function badgeText(width: number, height: number): string {
  return `${Math.round(width)} × ${Math.round(height)}`;
}

/**
 * The "W × H" badge for one scope box, centred outside its bottom.
 *
 * WHICH bottom is the one question here. For a box that also carries a
 * persistent name, "bottom" means the edge OPPOSITE the one the name resolved
 * to, taken from the same single contest, because two independent contests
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
  usesComponentAccent: boolean,
  selectionColor: number,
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
  // it: the same two palettes and the same active entry, so the pair reads as
  // one annotation rather than a caption and a chip. Purple whenever the
  // selection is component-family, which is the rule the outline already
  // follows; deciding it here rather than on the wire keeps the badge from
  // being the one label whose colour is chosen somewhere else.
  const accent = usesComponentAccent
    ? COMPONENT_SELECTION_COLOR
    : selectionColor;

  return {
    ...labelPlacementFields(placement),
    fontSize: SIZE_BADGE_FONT_PX,
    // 0xRRGGBBAA straight, opaque. A dimension readout has no hover state to
    // dim for, so the alpha is a constant rather than a policy.
    color: (accent | 0xff) >>> 0,
    text: badgeText(box.width, box.height),
  };
}

export function collectSelectionChrome(
  inputs: CollectSelectionChromeInputs,
): CollectedSelectionChrome {
  return collectSelectionChromeCore(inputs);
}
/** Private owner entry. Generic entry retains its original one-argument callback surface. */
export function collectCanonicalSelectionChrome(
  inputs: CollectSelectionChromeInputs,
  qualify: (id: string, node: import('@repo/engine/nodes').BaseNode) => boolean,
  capture: (qualified: boolean) => void,
): CollectedSelectionChrome {
  return collectSelectionChromeCore(inputs, qualify, capture);
}
function collectSelectionChromeCore(
  inputs: CollectSelectionChromeInputs,
  qualify?: (
    id: string,
    node: import('@repo/engine/nodes').BaseNode,
  ) => boolean,
  captureQualification?: (qualified: boolean) => void,
): CollectedSelectionChrome {
  const {
    selectedIds,
    viewportScale,
    dropTargetFrameId,
    graph,
    presence,
    worldTransformCache,
    editingNodeId = null,
    hoveredId = null,
    targetContexts,
    resolvedNodeTargets,
    visibility: gestureVisibility,
  } = inputs;
  const selection: FlatChromeSelection[] = [];
  const sizeBadges: FlatChromeLabel[] = [];
  const transformFrame =
    inputs.transformFrame ??
    createEffectiveTransformFrame(presence.getLocalPresence());
  const scopeBoxes = selectionScopeBoxes({
    selectedIds,
    graph,
    presence,
    worldTransformCache,
    transformFrame,
    resolvedNodeTargets,
  });
  let qualification = qualify !== undefined && scopeBoxes.length > 0;
  let contextIndex = 0;
  // Generic branch is the original loop: no extra source/context reads.
  const allMembers =
    qualify === undefined
      ? scopeBoxes.flatMap(({ scope }) => scope.members.map(({ id }) => id))
      : scopeBoxes.flatMap(({ scope }) => {
          if (scope.parentId !== null) qualification = false;
          return scope.members.map(({ id }) => {
            if (qualification) {
              const context = targetContexts?.[contextIndex];
              if (
                !context ||
                context.target.kind !== 'node' ||
                context.target.nodeId !== id ||
                !qualify(id, context.node)
              )
                qualification = false;
            }
            contextIndex++;
            return id;
          });
        });
  qualification &&=
    !scopeBoxes.some(({ segment }) => segment !== undefined) &&
    allMembers.length === selectedIds.size &&
    (resolvedNodeTargets?.size ?? 0) === 0;
  const combinedAccent = scopeUsesComponentAccent(graph, allMembers);
  const drawsOutlines = selectionOutlineVisible(gestureVisibility);
  const drawsIndividualOutlines =
    drawsOutlines &&
    selectedIds.size > 1 &&
    !selectionUsesAggregateOutline(selectedIds.size);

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
  // never resolve one. They are per selected id, not per scope.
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
  // Multi-selection outlines every member. A sole member is handled below,
  // where its contour is compared with the primary box to avoid double strokes.
  if (drawsIndividualOutlines) {
    for (const id of selectedIds) {
      const node = graph.getNode(id);
      if (!node) continue;
      const resolved = resolvedNodeTargets?.get(id);
      const outline = resolved
        ? resolvedTargetHoverChrome(
            resolved,
            inputs.contourCache,
            graph.getVersion(),
          )
        : collectHoverChrome({
            hoveredId: id,
            tool: 'move',
            graph,
            presence,
            worldTransformCache,
            transformFrame,
            contourCache: inputs.contourCache,
          });
      if (!outline) continue;
      const box = resolved
        ? (resolvedTargetSelectionBox(resolved)?.box ?? null)
        : effectiveWorldBox(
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
        usesComponentAccent: outline.usesComponentAccent,
        contour: outline.contour,
        isPrimary: false,
        showHandles: false,
        isDropTarget: false,
        handleMask: 0,
      });
    }
  }

  // -- one shared primary box and one set of handles ------------------------
  const single = selectedIds.size === 1;
  for (const { scope, box, segment } of scopeBoxes.slice(0, 1)) {
    // A zero-dimension single selection has no meaningful outline; the
    // interaction's hit geometry drops it for the same reason.
    if (single && !segment && (box.width === 0 || box.height === 0)) continue;

    // The handle SET is a node's own only when the selection IS that node: a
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
      allMembers,
      { ...capabilityVisibility, ...gestureVisibility },
      targetContexts,
    );
    inputs.captureWorldSummary?.({
      box,
      ...(segment ? { segment } : {}),
      resize: affordances.resize,
      rotation: affordances.rotation,
    });
    captureQualification?.(qualification);
    if (affordances.outline.visible) {
      const handleMask = segment
        ? SEGMENT_ENDPOINT_MASK
        : affordances.resize.visible
          ? maskOverlappingCornerHandles(
              affordances.resize.handleMask,
              rotatedScreenCorners(
                screenBoxFromWorld(box, { x: 0, y: 0, scale: viewportScale }),
              ),
            )
          : affordances.resize.handleMask;
      const primary: FlatChromeSelection = {
        bbox: {
          x: box.x,
          y: box.y,
          w: box.width,
          h: box.height,
          rotation: degToRad(box.rotation),
          skew: degToRad(box.skew),
        },
        usesComponentAccent: combinedAccent,
        isPrimary: true,
        showHandles: affordances.resize.visible,
        isDropTarget: false,
        handleMask,
      };
      selection.push(primary);
      if (single && !segment) {
        const id = scope.members[0]!.id;
        const resolved = resolvedNodeTargets?.get(id);
        const outline = resolved
          ? resolvedTargetHoverChrome(
              resolved,
              inputs.contourCache,
              graph.getVersion(),
            )
          : collectHoverChrome({
              hoveredId: id,
              tool: 'move',
              graph,
              presence,
              worldTransformCache,
              transformFrame,
              contourCache: inputs.contourCache,
            });
        const shape = selectionShapeOutline(primary, outline);
        if (shape) selection.push(shape);
      }
    }
    if (affordances.sizeBadge.visible) {
      // A scope that IS one eligible container is the case where the pair has
      // to face each other. Eligibility alone decides it: a name hidden by the
      // LOD gate or dropped by collision is still the edge the badge is not on.
      const named = soleNode ? eligibleForLabel(soleNode, graph) : false;
      const badge = sizeBadge(
        box,
        named,
        combinedAccent,
        inputs.selectionColor,
      );
      if (badge) sizeBadges.push(badge);
    }
  }

  return { selection, sizeBadges };
}

/** Existing aggregate branch from already-certified current world geometry. */
export function collectAggregateSelectionChromeFromSummary(
  summary: SelectionWorldSummary,
  usesComponentAccent: boolean,
  viewportScale: number,
  selectionColor: number,
): CollectedSelectionChrome {
  const box = summary.box;
  const resize = summary.resize;
  const handleMask = summary.segment
    ? SEGMENT_ENDPOINT_MASK
    : resize.visible
      ? maskOverlappingCornerHandles(
          resize.handleMask,
          rotatedScreenCorners(
            screenBoxFromWorld(box, { x: 0, y: 0, scale: viewportScale }),
          ),
        )
      : resize.handleMask;
  const selection: FlatChromeSelection[] = [
    {
      bbox: {
        x: box.x,
        y: box.y,
        w: box.width,
        h: box.height,
        rotation: degToRad(box.rotation),
        skew: degToRad(box.skew),
      },
      usesComponentAccent,
      isPrimary: true,
      showHandles: resize.visible,
      isDropTarget: false,
      handleMask,
    },
  ];
  const badge = sizeBadge(box, false, usesComponentAccent, selectionColor);
  return { selection, sizeBadges: badge ? [badge] : [] };
}

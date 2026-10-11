import {
  getParentingConfig,
  isAutoFittingContainer,
  type BaseNode,
  hasComponent,
  type TextCreationProperties,
  type TransformComponent,
} from '@repo/engine/nodes';
import {
  canonicalizeFlexState,
  createRuntimeFlexState,
  isCurrentFlexFlowChild,
  getNodeConstraints,
  hasAutoLayout,
  resolveFlexLayout,
  resolveConstraints,
  type ConstraintChildInput,
} from '@repo/engine/layout';
import type { NodeComponentOverride } from '../../core/PresenceProvider';
import { TextLayoutMetricsError } from '../../text-metrics/types';
import type { FlatTextEmptyParagraphStyle } from '../../render-core/readback/flattenTextDoc';
import { measureTextIntrinsic, textBoxFromMetrics } from './textIntrinsicSize';
import { resolveAutoLayoutBaselineOffset } from '../autoLayoutBaseline';
import {
  geometryValueEqual,
  orderedGeometryIds,
  ownedTransformGeometryRead,
} from './readPlan';
import { projectAutoFitContainer } from '../../rendering/helpers/autoFit';
import type {
  DefaultGeometryStageCandidates,
  GeometryStageContext,
  GeometryReadView,
  GeometryStage,
  SceneGeometryPlan,
} from './types';
import {
  isCurrentFlexFractionalTransform,
  markCurrentFlexFractionalTransform,
} from './types';
import {
  GeometryInvalidInputError,
  type GeometryProjectionEnvironment,
} from '../../geometry-projection/environment';
import type {
  TextLayoutMetricsProvider,
  TextMeasurementAdmission,
} from '../../text-metrics/types';

type CandidateKind = keyof DefaultGeometryStageCandidates;

const CANDIDATE_RULES: Record<
  CandidateKind,
  {
    readonly direction: 'top-down' | 'bottom-up';
    readonly eligible: (node: BaseNode) => boolean;
  }
> = {
  textIntrinsic: {
    direction: 'bottom-up',
    eligible: (node) =>
      hasComponent(node, 'text') && node.components.text.autoResize !== 'fixed',
  },
  autoLayout: {
    direction: 'bottom-up',
    eligible: (node) => node.components.children?.flexLayout != null,
  },
  groupResize: {
    direction: 'top-down',
    eligible: (node) => getParentingConfig(node).boxless,
  },
  constraints: {
    direction: 'top-down',
    eligible: (node) => {
      const parenting = getParentingConfig(node);
      return parenting.acceptsChildren && parenting.constrainsChildren;
    },
  },
  autoFit: {
    direction: 'bottom-up',
    eligible: isAutoFittingContainer,
  },
};

function orderedCandidateIds(
  read: GeometryReadView,
  ids: Iterable<string>,
  kind: CandidateKind,
  compareIds?: (left: string, right: string) => number,
): string[] {
  const { direction, eligible } = CANDIDATE_RULES[kind];
  const candidates = new Set<string>();
  for (const id of ids) {
    const node = read.getNode(id);
    if (node && eligible(node)) candidates.add(id);
  }
  return orderedGeometryIds(read, candidates, direction, compareIds);
}

/** Canonical stages change only transforms, so membership and stage ordering
 * stay valid for this projection. Discover each role at its own diagnostic
 * boundary, sharing call-local node reads. Preserve frontier insertion order
 * for locale ties, independently of the quantity scheduler's comparator. */
export function prepareDefaultGeometryStageCandidates(
  read: GeometryReadView,
  affectedIds: ReadonlySet<string>,
  environment?: GeometryProjectionEnvironment,
): DefaultGeometryStageCandidates {
  const ids = [...affectedIds];
  const nodes: (BaseNode | undefined)[] = [];
  const orderedByKind: Partial<Record<CandidateKind, readonly string[]>> = {};
  const ordered = (kind: CandidateKind): readonly string[] => {
    const previous = orderedByKind[kind];
    if (previous !== undefined) return previous;
    const { direction, eligible } = CANDIDATE_RULES[kind];
    const candidates = new Set<string>();
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i]!;
      // Interleave first reads with this role's predicate: reading every node
      // up-front could let a later node's read hide an earlier predicate error.
      if (i === nodes.length) nodes.push(read.getNode(id));
      const node = nodes[i];
      if (node && eligible(node)) candidates.add(id);
    }
    const result = orderedGeometryIds(
      read,
      candidates,
      direction,
      environment?.compareCodeUnits,
    );
    orderedByKind[kind] = result;
    return result;
  };
  return {
    get textIntrinsic() {
      return ordered('textIntrinsic');
    },
    get autoLayout() {
      return ordered('autoLayout');
    },
    get groupResize() {
      return ordered('groupResize');
    },
    get constraints() {
      return ordered('constraints');
    },
    get autoFit() {
      return ordered('autoFit');
    },
  };
}

function stageCandidateIds(
  context: GeometryStageContext,
  kind: CandidateKind,
): readonly string[] {
  return (
    context.getDefaultStageCandidates?.()[kind] ??
    orderedCandidateIds(
      context.read,
      context.affectedIds,
      kind,
      context.environment?.compareCodeUnits,
    )
  );
}

function setDesiredTransform(
  plan: Map<string, NodeComponentOverride>,
  id: string,
  transform: TransformComponent,
  preserveCurrentFlexFraction = false,
): void {
  const previous = plan.get(id);
  const patch = {
    ...previous,
    transform,
  };
  plan.set(
    id,
    preserveCurrentFlexFraction || isCurrentFlexFractionalTransform(previous)
      ? markCurrentFlexFractionalTransform(patch)
      : patch,
  );
}

function isEffectivelyVisible(read: GeometryReadView, id: string): boolean {
  const visited = new Set<string>();
  let currentId: string | null | undefined = id;
  while (currentId) {
    const current = read.getNode(currentId);
    if (!current) return false;
    if (!current.components.appearance.visible) return false;
    if (visited.has(currentId)) return false;
    visited.add(currentId);
    currentId = read.getParentId(currentId);
  }
  return currentId === null;
}

/**
 * The caret's typing style for the ONE locally edited node, in the shape
 * `flattenTextDoc` synthesizes an empty paragraph's run from.
 *
 * Italic is absent from `TextCreationProperties` — the product's creation
 * memory carries family, weight, size, line height and tracking — so the
 * synthesized run is upright. The first typed character materializes the real
 * marks and this stops being consulted.
 */
function caretParagraphStyle(
  properties: TextCreationProperties,
): FlatTextEmptyParagraphStyle {
  return {
    fontFamily: properties.fontFamily,
    fontWeight: properties.fontWeight,
    italic: false,
    fontSize: properties.fontSize,
    lineHeight: properties.lineHeight,
  };
}

/**
 * Size every non-fixed text node from the canonical render-core SkParagraph
 * implementation in the frame the change lands.
 *
 * The stage owns the resize-mode policy and nothing else; the measurement and
 * its gating live in `textIntrinsicSize.ts`. Three properties are load-bearing:
 *
 * - **The box it measures against is the box it reads**, i.e. the EFFECTIVE
 *   one. `read` is the projection's patched view over the graph (and, in a
 *   live-edit projection, over the LocalScene overlay), so a gesture in flight
 *   supplies the live width and the paragraph wraps to the width the user is
 *   dragging — the same box render-core's `effective_layout_box` gives paint.
 *   Reading `baseRead` here would re-wrap to the committed width and text
 *   would reflow differently during a drag than after it.
 * - **No provider means no patch.** Never an estimated box and never a stale
 *   one: the node keeps whatever box it already had until an authority exists.
 * - **The lower bound is restored, and it is the only quantization here.**
 *   `textBoxFromMetrics` ceils every axis a mode owns, so the transform this
 *   stage writes is already the smallest whole-pixel box that contains the
 *   measurement — never a fraction the storage boundary would otherwise round
 *   down and clip. See `textIntrinsicSize.ts#ceilContentExtent` for why that
 *   is also what makes a second projection over an unchanged node converge.
 */
const textIntrinsicStage: GeometryStage = {
  name: 'text-intrinsic',
  project(context) {
    const { read, activeTextCreationProperties, textLayoutMetrics } = context;
    const plan = new Map<string, NodeComponentOverride>();
    if (!textLayoutMetrics) return plan;
    for (const id of stageCandidateIds(context, 'textIntrinsic')) {
      const node = read.getNode(id);
      if (
        !node ||
        !hasComponent(node, 'text') ||
        node.components.text.autoResize === 'fixed'
      )
        continue;
      const transform = node.components.transform;
      const activeProperties =
        activeTextCreationProperties?.nodeId === id
          ? activeTextCreationProperties.value
          : undefined;
      let metrics;
      try {
        metrics = measureTextIntrinsic(
          textLayoutMetrics,
          id,
          node.components.text,
          transform,
          activeProperties ? caretParagraphStyle(activeProperties) : undefined,
          context.textMeasurementAdmission,
        );
      } catch (error) {
        // "The provider could not answer" is the ONE failure this stage
        // absorbs, and it absorbs it exactly the way it absorbs having no
        // provider at all: leave the box alone this frame. Anything else — a
        // measurement of the WRONG state above all — escapes, because a box
        // written from it would be wrong in a way nothing downstream could
        // attribute, and a thrown frame is cheaper to find than that.
        if (error instanceof TextLayoutMetricsError) {
          // Past the aggregate pass ceiling every remaining node is deferred
          // by the ledger without being flattened, so walking on stays O(1)
          // per node. The admitted prefix may still commit; every deferred
          // box stays untouched and is named on the typed limit diagnostic,
          // which is how a caller knows what a later pass still owes.
          continue;
        }
        throw error;
      }
      const { width, height } = textBoxFromMetrics(
        node.components.text.autoResize,
        metrics,
        transform,
      );
      if (width !== transform.width || height !== transform.height) {
        setDesiredTransform(plan, id, { ...transform, width, height });
      }
    }
    return plan;
  },
};

export function projectAutoLayout(
  read: GeometryReadView,
  frameIds: readonly string[],
  environment?: GeometryProjectionEnvironment,
  textLayoutMetrics: GeometryStageContext['textLayoutMetrics'] = null,
  activeTextCreationProperties?: GeometryStageContext['activeTextCreationProperties'],
  textMeasurementAdmission?: TextMeasurementAdmission,
): SceneGeometryPlan {
  return projectOrderedAutoLayout(
    read,
    orderedCandidateIds(
      read,
      frameIds,
      'autoLayout',
      environment?.compareCodeUnits,
    ),
    environment,
    textLayoutMetrics,
    activeTextCreationProperties,
    textMeasurementAdmission,
  );
}

function projectOrderedAutoLayout(
  read: GeometryReadView,
  frames: readonly string[],
  environment?: GeometryProjectionEnvironment,
  textLayoutMetrics: TextLayoutMetricsProvider | null = null,
  activeTextCreationProperties?: GeometryStageContext['activeTextCreationProperties'],
  textMeasurementAdmission?: TextMeasurementAdmission,
): SceneGeometryPlan {
  const plan = new Map<string, NodeComponentOverride>();
  const effective = ownedTransformGeometryRead(read, plan);

  for (const frameId of frames) {
    const frame = effective.getNode(frameId);
    if (!frame || !isEffectivelyVisible(effective, frameId)) continue;
    const flexLayout = frame?.components.children?.flexLayout;
    if (frame && flexLayout) {
      const effectiveFrameVisible = isEffectivelyVisible(effective, frameId);
      const children = [];
      for (const childId of effective.getChildIds(frameId)) {
        const child = effective.getNode(childId);
        if (!child) continue;
        children.push(child);
      }
      const wantsBaseline =
        effectiveFrameVisible &&
        flexLayout.direction === 'horizontal' &&
        flexLayout.alignment.vertical === 'baseline';
      const baselineOffsets = new Map<string, number | null | undefined>();
      if (wantsBaseline) {
        for (const child of children) {
          if (!isCurrentFlexFlowChild(child)) continue;
          if (textMeasurementAdmission?.exhausted) {
            // Same deferral the sizing stage records, taken here before the
            // baseline oracle is asked: the row is laid out with what was
            // admitted, and a later pass owes the rest.
            if (hasComponent(child, 'text'))
              textMeasurementAdmission.defer(child.id);
            continue;
          }
          const activeProperties =
            activeTextCreationProperties?.nodeId === child.id
              ? activeTextCreationProperties.value
              : undefined;
          const baseline = resolveAutoLayoutBaselineOffset(
            child,
            environment,
            textLayoutMetrics,
            activeProperties
              ? caretParagraphStyle(activeProperties)
              : undefined,
            textMeasurementAdmission,
          );
          baselineOffsets.set(child.id, baseline);
        }
      }
      const authored = createRuntimeFlexState(
        frame,
        children,
        {
          surface: 'native-scene',
          revision: 'crystal-flex-1',
        },
        effectiveFrameVisible,
        baselineOffsets,
      );
      if (authored) {
        const canonicalResult = canonicalizeFlexState(authored);
        if (
          canonicalResult.diagnostics.length > 0 ||
          canonicalResult.truncatedDiagnosticCount > 0
        ) {
          throw new GeometryInvalidInputError([
            ...canonicalResult.diagnostics.map(({ code, path }) => ({
              code,
              path: `${frameId}.${path}`,
            })),
            ...(canonicalResult.truncatedDiagnosticCount === 0
              ? []
              : [
                  {
                    code: 'diagnostics-truncated',
                    path: `${frameId}.canonicalization`,
                  },
                ]),
          ]);
        }
        const canonical = canonicalResult.state;
        const resolution = resolveFlexLayout(canonical);
        if (resolution.diagnostics.length > 0) {
          throw new GeometryInvalidInputError(
            resolution.diagnostics.map(({ code, path }) => ({
              code,
              path: `${frameId}.${path}`,
            })),
          );
        }
        if (
          !geometryValueEqual(frame.components.transform, resolution.container)
        ) {
          setDesiredTransform(
            plan,
            frameId,
            {
              ...frame.components.transform,
              ...resolution.container,
            },
            true,
          );
        }
        for (const [childId, position] of resolution.items) {
          const child = effective.getNode(childId);
          if (!child) continue;
          const current = child.components.transform;
          if (!geometryValueEqual(current, position)) {
            setDesiredTransform(
              plan,
              childId,
              { ...current, ...position },
              true,
            );
          }
        }
      }
    }
  }
  return plan;
}

const autoLayoutStage: GeometryStage = {
  name: 'auto-layout',
  project(context) {
    const { read, environment, activeTextCreationProperties } = context;
    return projectOrderedAutoLayout(
      read,
      stageCandidateIds(context, 'autoLayout'),
      environment,
      context.textLayoutMetrics,
      activeTextCreationProperties,
      context.textMeasurementAdmission,
    );
  },
};

const groupResizeStage: GeometryStage = {
  name: 'group-resize',
  project(context) {
    const { baseRead, read } = context;
    const plan = new Map<string, NodeComponentOverride>();
    for (const id of stageCandidateIds(context, 'groupResize')) {
      const group = read.getNode(id);
      const baseGroup = baseRead.getNode(id);
      if (!group || !baseGroup || !getParentingConfig(group).boxless) continue;
      const parent = group.parentId ? read.getNode(group.parentId) : undefined;
      const parentLayout = parent?.components.children?.flexLayout;
      const childLayout = group.components.layoutChild;
      if (
        !parentLayout ||
        !childLayout ||
        childLayout.participation === 'absolute'
      )
        continue;
      const fillWidth = childLayout.sizing.horizontal === 'fill';
      const fillHeight = childLayout.sizing.vertical === 'fill';
      const baseTransform = baseGroup.components.transform;
      const transform = group.components.transform;
      const scaleX =
        fillWidth && baseTransform.width !== 0
          ? transform.width / baseTransform.width
          : 1;
      const scaleY =
        fillHeight && baseTransform.height !== 0
          ? transform.height / baseTransform.height
          : 1;
      if (scaleX === 1 && scaleY === 1) continue;
      const visit = (parentId: string): void => {
        for (const childId of baseRead.getChildIds(parentId)) {
          const baseChild = baseRead.getNode(childId);
          if (!baseChild) continue;
          const childTransform = baseChild.components.transform;
          setDesiredTransform(plan, childId, {
            ...childTransform,
            x: childTransform.x * scaleX,
            y: childTransform.y * scaleY,
            width: childTransform.width * scaleX,
            height: childTransform.height * scaleY,
          });
          visit(childId);
        }
      };
      visit(id);
    }
    return plan;
  },
};

const constraintsStage: GeometryStage = {
  name: 'constraints',
  project(context) {
    const { baseRead, read, previousContainerSizes } = context;
    const plan = new Map<string, NodeComponentOverride>();
    for (const id of stageCandidateIds(context, 'constraints')) {
      const frame = read.getNode(id);
      if (!frame || !getParentingConfig(frame).acceptsChildren) continue;
      if (!getParentingConfig(frame).constrainsChildren) continue;
      const current = frame.components.transform;
      const base = baseRead.getNode(id)?.components.transform;
      const previous =
        previousContainerSizes.get(id) ??
        (base && { width: base.width, height: base.height });
      if (
        !previous ||
        (previous.width === current.width && previous.height === current.height)
      )
        continue;
      const children: ConstraintChildInput[] = [];
      for (const childId of baseRead.getChildIds(id)) {
        const child = baseRead.getNode(childId);
        if (
          !child ||
          (hasAutoLayout(frame) &&
            child.components.layoutChild?.participation !== 'absolute')
        )
          continue;
        const transform = child.components.transform;
        children.push({
          id: childId,
          transform: {
            x: transform.x,
            y: transform.y,
            width: transform.width,
            height: transform.height,
          },
          constraints: getNodeConstraints(child),
        });
      }
      for (const [childId, patch] of resolveConstraints(
        previous,
        current,
        children,
      )) {
        const child = read.getNode(childId);
        if (child)
          setDesiredTransform(plan, childId, {
            ...child.components.transform,
            ...patch,
          });
      }
    }
    return plan;
  },
};

const autoFitStage: GeometryStage = {
  name: 'auto-fit',
  project(context) {
    const { read } = context;
    const plan = new Map<string, NodeComponentOverride>();
    for (const id of stageCandidateIds(context, 'autoFit')) {
      const node = read.getNode(id);
      if (!node) continue;
      const childIds = read.getChildIds(id);
      const children = childIds.flatMap((childId) => {
        const child = read.getNode(childId);
        return child ? [child] : [];
      });
      const projection = projectAutoFitContainer(node, children);
      if (!projection) continue;
      const { x: offsetX, y: offsetY } = projection.childOffset;
      const transform = node.components.transform;
      const { width, height } = projection.transform;
      if (
        offsetX !== 0 ||
        offsetY !== 0 ||
        transform.width !== width ||
        transform.height !== height
      ) {
        setDesiredTransform(plan, id, projection.transform);
      }
      if (offsetX !== 0 || offsetY !== 0) {
        for (const childId of childIds) {
          const child = read.getNode(childId);
          if (!child) continue;
          const childTransform = child.components.transform;
          setDesiredTransform(plan, childId, {
            ...childTransform,
            x: childTransform.x - offsetX,
            y: childTransform.y - offsetY,
          });
        }
      }
    }
    return plan;
  },
};

export const DEFAULT_GEOMETRY_STAGES: readonly GeometryStage[] = [
  textIntrinsicStage,
  autoLayoutStage,
  groupResizeStage,
  constraintsStage,
  autoFitStage,
];

/** Creates the exact five-stage projection sequence for an explicit runtime. */
export function createDefaultGeometryStages(
  environment: GeometryProjectionEnvironment,
): readonly GeometryStage[] {
  return Object.freeze(
    DEFAULT_GEOMETRY_STAGES.map((stage) =>
      Object.freeze({
        name: stage.name,
        project(context: GeometryStageContext): SceneGeometryPlan {
          return stage.project({ ...context, environment });
        },
      }),
    ),
  );
}

import { visitSceneHierarchy } from '@repo/engine/scene';
import {
  getParentingConfig,
  hasComponent,
  type TextCreationProperties,
  type TransformComponent,
} from '@repo/engine/nodes';
import {
  canonicalizeFlexState,
  createRuntimeFlexState,
  isCurrentFlexFlowChild,
  hasAutoLayout,
  resolveFlexLayout,
  settleNestedFlexLayoutSteps,
  type FlexBoxChange,
  collectConstraintParticipants,
  localizeConstraintPatch,
  resolveConstraints,
  type ConstraintParticipant,
  type ConstraintPatch,
} from '@repo/engine/layout';
import { transformAffine } from '@repo/engine/geometry';
import type { NodeComponentOverride } from '../../core/PresenceProvider';
import { TextLayoutMetricsError } from '../../text-metrics/types';
import type { FlatTextEmptyParagraphStyle } from '../../render-core/readback/flattenTextDoc';
import {
  measureTextIntrinsic,
  textBoxFromMetrics,
  textMetricsResourceVersion,
} from './textIntrinsicSize';
import { resolveAutoLayoutBaselineOffset } from '../autoLayoutBaseline';
import {
  geometryValueEqual,
  orderedAffectedIds,
  resolvedAffectedIds,
  patchedGeometryRead,
} from './readPlan';
import {
  applyAutoFitProjection,
  canAutoFitChildren,
  projectAutoFitContainer,
} from '../../rendering/helpers/autoFit';
import type {
  GeometryStageContext,
  GeometryReadView,
  GeometryStage,
  SceneGeometryPlan,
  GeometryOutputScope,
  GeometryTransformField,
} from './types';
import {
  drainSteps,
  isCurrentFlexFractionalTransform,
  markCurrentFlexFractionalTransform,
  type GeometryStepPause,
} from './types';
import {
  GeometryInvalidInputError,
  type GeometryProjectionEnvironment,
} from '../../geometry-projection/environment';
import type { TextMeasurementAdmission } from '../../text-metrics/types';

const NEVER_PAUSE: GeometryStepPause = () => false;

function reportFields(
  report: GeometryStageContext['reportOutput'],
  nodeId: string,
  fields: readonly GeometryTransformField[],
  inputs: GeometryOutputScope['inputs'],
): void {
  if (!report) return;
  for (const field of fields) report({ nodeId, field, inputs });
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

/**
 * Whether a node and every ancestor up to a page root are visible, memoized for
 * one read. Geometry stages never write `appearance`, so within a projection
 * the answer is fixed: each ancestor chain is walked once and shared by every
 * node under it, instead of once per node. A missing node, a cycle or a chain
 * that never reaches a root is not visible.
 */
function createVisibilityReader(
  read: GeometryReadView,
): (id: string) => boolean {
  const known = new Map<string, boolean>();
  return (id) => {
    const path: string[] = [];
    const onPath = new Set<string>();
    let currentId: string | null | undefined = id;
    let result: boolean | undefined;
    while (result === undefined) {
      if (currentId === null) {
        result = true;
        break;
      }
      if (currentId === undefined) {
        result = false;
        break;
      }
      const memo = known.get(currentId);
      if (memo !== undefined) {
        result = memo;
        break;
      }
      const current = read.getNode(currentId);
      if (
        !current ||
        !current.components.appearance.visible ||
        onPath.has(currentId)
      ) {
        result = false;
        break;
      }
      onPath.add(currentId);
      path.push(currentId);
      currentId = read.getParentId(currentId);
    }
    for (const visited of path) known.set(visited, result);
    return result;
  };
}

/**
 * The caret's typing style for the ONE locally edited node, in the shape
 * `flattenTextDoc` synthesizes an empty paragraph's run from.
 *
 * Italic is absent from `TextCreationProperties` (the product's creation
 * memory carries family, weight, size, line height and tracking) so the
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
 *   dragging: the same box render-core's `effective_layout_box` gives paint.
 *   Reading `baseRead` here would re-wrap to the committed width and text
 *   would reflow differently during a drag than after it.
 * - **No provider means no patch.** Never an estimated box and never a stale
 *   one: the node keeps whatever box it already had until an authority exists.
 * - **Measurement precision follows the commit policy.** Native Flex retains
 *   fractional extents and positions. Elsewhere the lower bound is restored:
 *
 *   `textBoxFromMetrics` ceils every axis a mode owns, so the transform this
 *   stage writes is already the smallest whole-pixel box that contains the
 *   measurement, never a fraction the storage boundary would otherwise round
 *   down and clip. See `textIntrinsicSize.ts#ceilContentExtent` for why that
 *   is also what makes a second projection over an unchanged node converge.
 */
function* textIntrinsicSteps(
  context: GeometryStageContext,
  pause: GeometryStepPause,
): Generator<void, SceneGeometryPlan, void> {
  const { read, affectedIds, activeTextCreationProperties, textLayoutMetrics } =
    context;
  const plan = new Map<string, NodeComponentOverride>();
  if (!textLayoutMetrics) {
    if (context.deferOutput)
      for (const id of affectedIds) {
        if (pause()) yield;
        const node = read.getNode(id);
        if (node && hasComponent(node, 'text')) context.deferOutput(id);
      }
    return plan;
  }
  for (const id of orderedAffectedIds(context, 'bottom-up')) {
    if (pause()) yield;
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
      // provider at all: leave the box alone this frame. Anything else, a
      // measurement of the WRONG state above all, escapes, because a box
      // written from it would be wrong in a way nothing downstream could
      // attribute, and a thrown frame is cheaper to find than that.
      if (error instanceof TextLayoutMetricsError) {
        context.deferOutput?.(id);
        // Past the aggregate pass ceiling every remaining node is deferred
        // by the ledger without being flattened, so walking on stays O(1)
        // per node. The admitted prefix may still commit; every deferred
        // box stays untouched and is named on the typed limit diagnostic,
        // which is how a caller knows what a later pass still owes.
        continue;
      }
      throw error;
    }
    const parentId = read.getParentId(id);
    const parent = parentId ? read.getNode(parentId) : undefined;
    const preserveFractional =
      Boolean(parent?.components.children?.flexLayout) &&
      isCurrentFlexFlowChild(node);
    const { width, height } = textBoxFromMetrics(
      node.components.text.autoResize,
      metrics,
      transform,
      preserveFractional,
    );
    if (context.reportOutput) {
      const mode = node.components.text.autoResize;
      const truncationInputs =
        node.components.text.textTruncation === 'ending'
          ? [{ nodeId: id, quantity: 'allocated-block' } as const]
          : [];
      if (mode !== 'auto-height')
        context.reportOutput({
          nodeId: id,
          field: 'width',
          value: width,
          resourceVersion: textMetricsResourceVersion(textLayoutMetrics),
          inputs: [
            { nodeId: id, quantity: 'intrinsic-inline' },
            ...truncationInputs,
          ],
        });
      context.reportOutput({
        nodeId: id,
        field: 'height',
        value: height,
        resourceVersion: textMetricsResourceVersion(textLayoutMetrics),
        inputs: [
          { nodeId: id, quantity: 'intrinsic-block' },
          { nodeId: id, quantity: 'baseline' },
          ...truncationInputs,
          ...(mode === 'auto-height'
            ? [{ nodeId: id, quantity: 'allocated-inline' } as const]
            : []),
        ],
      });
    }
    if (width !== transform.width || height !== transform.height) {
      // Flex already owns fractional positions. An intrinsic-only extent
      // change must keep that precision even when layout needs no further patch.
      setDesiredTransform(
        plan,
        id,
        { ...transform, width, height },
        preserveFractional,
      );
    }
  }
  return plan;
}

const textIntrinsicStage: GeometryStage = {
  name: 'text-intrinsic',
  project: (context) => drainSteps(textIntrinsicSteps(context, NEVER_PAUSE)),
  projectSteps: textIntrinsicSteps,
};

export function projectOrderedAutoLayout(
  ...args: Parameters<typeof projectOrderedAutoLayoutSteps>
): SceneGeometryPlan {
  return drainSteps(projectOrderedAutoLayoutSteps(...args));
}

/** `projectOrderedAutoLayout`, suspendable between containers. */
export function* projectOrderedAutoLayoutSteps(
  read: GeometryReadView,
  bottomUpIds: readonly string[],
  environment?: GeometryProjectionEnvironment,
  textLayoutMetrics: GeometryStageContext['textLayoutMetrics'] = null,
  activeTextCreationProperties?: GeometryStageContext['activeTextCreationProperties'],
  textMeasurementAdmission?: TextMeasurementAdmission,
  reportOutput?: GeometryStageContext['reportOutput'],
  deferOutput?: GeometryStageContext['deferOutput'],
  baselineResource?: GeometryStageContext['baselineResource'],
  pause: GeometryStepPause = NEVER_PAUSE,
): Generator<void, SceneGeometryPlan, void> {
  const plan = new Map<string, NodeComponentOverride>();
  const effective = patchedGeometryRead(read, plan);
  const isEffectivelyVisible = createVisibilityReader(effective);
  let nestedAllocationChanged = false;
  const solve = (frameId: string, changed?: FlexBoxChange<string>): boolean => {
    const frame = effective.getNode(frameId);
    const flexLayout = frame?.components.children?.flexLayout;
    if (frame && flexLayout && isEffectivelyVisible(frameId)) {
      const children = [];
      for (const childId of effective.getChildIds(frameId)) {
        const child = effective.getNode(childId);
        if (!child) continue;
        children.push(child);
      }
      const wantsBaseline =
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
            if (hasComponent(child, 'text')) {
              textMeasurementAdmission.defer(child.id);
              deferOutput?.(child.id);
            }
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
          if (baseline.status === 'unavailable') deferOutput?.(child.id);
          else if (baseline.status === 'available')
            baselineResource?.(child.id, baseline.resourceVersion);
          baselineOffsets.set(child.id, baseline.offset);
        }
      }
      const parentId = effective.getParentId(frameId);
      const parentLayout = parentId
        ? (effective.getNode(parentId)?.components.children?.flexLayout ?? null)
        : null;
      const authored = createRuntimeFlexState(
        frame,
        children,
        {
          surface: 'native-scene',
          revision: 'crystal-flex-1',
        },
        true,
        baselineOffsets,
        parentLayout,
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
        if (reportOutput) {
          const flow = children.filter(isCurrentFlexFlowChild);
          const reservationInputs = (axis: 'inline' | 'block') =>
            flow.flatMap((child) => {
              const transform = child.components.transform;
              const affine = transformAffine(transform);
              // The engine has an exact identity-reservation fast path for
              // straight axes. Otherwise the AABB consumes the cross dimension
              // wherever its corresponding affine coefficient is nonzero.
              const straight =
                transform.rotation % 180 === 0 && !transform.skew;
              const coupled =
                !straight &&
                (axis === 'inline' ? affine.c !== 0 : affine.b !== 0);
              const other = axis === 'inline' ? 'block' : 'inline';
              return [
                { nodeId: child.id, quantity: `allocated-${axis}` } as const,
                { nodeId: child.id, quantity: `intrinsic-${axis}` } as const,
                { nodeId: child.id, quantity: `reservation-${axis}` } as const,
                ...(coupled
                  ? [
                      {
                        nodeId: child.id,
                        quantity: `allocated-${other}`,
                      } as const,
                    ]
                  : []),
              ];
            });
          const flowInputs = {
            inline: reservationInputs('inline'),
            block: reservationInputs('block'),
          };
          for (const [axis, dimension, position] of [
            ['inline', 'width', 'x'],
            ['block', 'height', 'y'],
          ] as const) {
            // Wrapped line membership is chosen from main-axis reservations.
            // Every cross-axis extent/placement therefore also consumes them.
            // Runtime Fill/automatic distribution may resolve authored Hug to
            // Fixed, so use the same canonical state as the layout solver.
            const wrapsAcrossInline =
              axis === 'block' &&
              canonical.container.wrap &&
              canonical.container.direction === 'horizontal' &&
              canonical.container.sizing.horizontal === 'fixed';
            const inputs: GeometryOutputScope['inputs'] = [
              ...(wrapsAcrossInline
                ? [
                    { nodeId: frameId, quantity: 'allocated-inline' } as const,
                    ...flowInputs.inline,
                  ]
                : []),
              { nodeId: frameId, quantity: `allocated-${axis}` },
              { nodeId: frameId, quantity: `intrinsic-${axis}` },
              { nodeId: frameId, quantity: `reservation-${axis}` },
              ...(wantsBaseline
                ? flow.map((child) => ({
                    nodeId: child.id,
                    quantity: 'baseline' as const,
                  }))
                : []),
              ...flowInputs[axis],
            ];
            const physical = axis === 'inline' ? 'horizontal' : 'vertical';
            if (
              flexLayout.sizing[physical] === 'hug' ||
              resolution.container[dimension] !==
                frame.components.transform[dimension]
            )
              reportFields(reportOutput, frameId, [dimension], inputs);
            for (const child of flow) {
              reportFields(reportOutput, child.id, [position], inputs);
              if (child.components.layoutChild?.sizing[physical] === 'fill')
                reportFields(reportOutput, child.id, [dimension], inputs);
            }
          }
        }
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
          const next = {
            ...frame.components.transform,
            ...resolution.container,
          };
          changed?.(
            frameId,
            parentId ?? null,
            frame.components.transform,
            next,
          );
          setDesiredTransform(plan, frameId, next, true);
        }
        for (const [childId, position] of resolution.items) {
          const child = effective.getNode(childId);
          if (!child) continue;
          const current = child.components.transform;
          if (!geometryValueEqual(current, position)) {
            const next = { ...current, ...position };
            if (
              child.components.children?.flexLayout &&
              (current.width !== next.width || current.height !== next.height)
            )
              nestedAllocationChanged = true;
            changed?.(childId, frameId, current, next);
            setDesiredTransform(plan, childId, next, true);
          }
        }
      }
    }
    return true;
  };
  for (const id of bottomUpIds) {
    if (pause()) yield;
    solve(id);
  }
  if (!nestedAllocationChanged) return plan;

  // A parent allocated space after its child was solved bottom-up. Resolve
  // those dependencies within this stage so other stages see the full descent.
  // Keep the first sweep for the outer multi-stage cycle diagnostic if this
  // Flex island oscillates.
  const firstSweep = new Map(plan);
  const containers = bottomUpIds.filter(
    (id) => read.getNode(id)?.components.children?.flexLayout,
  );
  const settlement = yield* settleNestedFlexLayoutSteps(
    containers,
    solve,
    pause,
  );
  return settlement.converged ? plan : firstSweep;
}

function* autoLayoutSteps(
  context: GeometryStageContext,
  pause: GeometryStepPause,
): Generator<void, SceneGeometryPlan, void> {
  const { read, environment, activeTextCreationProperties } = context;
  return yield* projectOrderedAutoLayoutSteps(
    read,
    resolvedAffectedIds(context, 'bottom-up'),
    environment,
    context.textLayoutMetrics,
    activeTextCreationProperties,
    context.textMeasurementAdmission,
    context.reportOutput,
    context.deferOutput,
    context.baselineResource,
    pause,
  );
}

const autoLayoutStage: GeometryStage = {
  name: 'auto-layout',
  project: (context) => drainSteps(autoLayoutSteps(context, NEVER_PAUSE)),
  projectSteps: autoLayoutSteps,
};

function* groupResizeSteps(
  context: GeometryStageContext,
  pause: GeometryStepPause,
): Generator<void, SceneGeometryPlan, void> {
  const { baseRead, read } = context;
  const plan = new Map<string, NodeComponentOverride>();
  for (const id of orderedAffectedIds(context, 'top-down')) {
    if (pause()) yield;
    const group = read.getNode(id);
    if (!group || !getParentingConfig(group).boxless) continue;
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
    const baseGroup = baseRead.getNode(id);
    if (!baseGroup) continue;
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
    visitSceneHierarchy(baseRead.getChildIds(id), (childId) => {
      const baseChild = baseRead.getNode(childId);
      if (!baseChild) return;
      const childTransform = baseChild.components.transform;
      if (context.reportOutput)
        for (const [axis, dimension, position] of [
          ['inline', 'width', 'x'],
          ['block', 'height', 'y'],
        ] as const) {
          reportFields(
            context.reportOutput,
            childId,
            [dimension, position],
            [
              { nodeId: id, quantity: `allocated-${axis}` },
              { nodeId: childId, quantity: `allocated-${axis}` },
              { nodeId: childId, quantity: `position-${axis}` },
            ],
          );
        }
      setDesiredTransform(plan, childId, {
        ...childTransform,
        x: childTransform.x * scaleX,
        y: childTransform.y * scaleY,
        width: childTransform.width * scaleX,
        height: childTransform.height * scaleY,
      });
      return baseRead.getChildIds(childId);
    });
  }
  return plan;
}

const groupResizeStage: GeometryStage = {
  name: 'group-resize',
  project: (context) => drainSteps(groupResizeSteps(context, NEVER_PAUSE)),
  projectSteps: groupResizeSteps,
};

function* constraintsSteps(
  context: GeometryStageContext,
  pause: GeometryStepPause,
): Generator<void, SceneGeometryPlan, void> {
  const { baseRead, read, previousContainerSizes } = context;
  const plan = new Map<string, NodeComponentOverride>();
  // A frame-space patch, back in each written node's own parent space: under
  // the groups as this pass places them, which auto-fit may have moved since
  // the frame's old geometry was read, so a settled pass reproduces itself.
  const applyParticipantPatch = (
    participant: ConstraintParticipant,
    patch: ConstraintPatch,
  ): void => {
    const offset = { x: 0, y: 0 };
    for (const groupId of participant.via) {
      const group = read.getNode(groupId)?.components.transform;
      offset.x += group?.x ?? 0;
      offset.y += group?.y ?? 0;
    }
    const local = new Map<string, ConstraintPatch>();
    localizeConstraintPatch({ ...participant, offset }, patch, local);
    for (const [nodeId, box] of local) {
      const node = read.getNode(nodeId);
      if (node)
        setDesiredTransform(plan, nodeId, {
          ...node.components.transform,
          ...box,
        });
    }
  };
  for (const id of orderedAffectedIds(context, 'top-down')) {
    if (pause()) yield;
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
      (previous.width === current.width &&
        previous.height === current.height &&
        !baseRead
          .getChildIds(id)
          .some((childId) => context.constraintBaselines?.has(childId)))
    )
      continue;
    // The frame's children and, through any group passing constraints
    // through, that group's children, boxed in the frame's own space.
    const children = collectConstraintParticipants(
      baseRead,
      id,
      (child) =>
        !hasAutoLayout(frame) ||
        child.components.layoutChild?.participation === 'absolute',
    );
    if (context.reportOutput)
      for (const child of children) {
        for (const [axis, dimension, position] of [
          ['inline', 'width', 'x'],
          ['block', 'height', 'y'],
        ] as const) {
          const constraint =
            child.constraints[axis === 'inline' ? 'horizontal' : 'vertical'];
          const fields: GeometryTransformField[] =
            constraint === 'scale'
              ? [dimension, position]
              : constraint === 'stretch'
                ? [dimension]
                : constraint === 'min'
                  ? []
                  : [position];
          const inputs = [
            { nodeId: id, quantity: `allocated-${axis}` } as const,
            ...child.via.map(
              (groupId) =>
                ({ nodeId: groupId, quantity: `position-${axis}` }) as const,
            ),
            { nodeId: child.id, quantity: `allocated-${axis}` } as const,
            { nodeId: child.id, quantity: `position-${axis}` } as const,
          ];
          reportFields(context.reportOutput, child.id, fields, inputs);
          for (const content of child.contents ?? [])
            reportFields(
              context.reportOutput,
              content.id,
              constraint === 'scale' || constraint === 'stretch'
                ? [dimension, position]
                : [],
              inputs,
            );
        }
      }
    for (const input of children) {
      const baselines = context.constraintBaselines?.get(input.id);
      const old = {
        width: baselines?.width?.parentExtent ?? previous.width,
        height: baselines?.height?.parentExtent ?? previous.height,
      };
      const source = {
        ...input,
        transform: {
          x: baselines?.width?.position ?? input.transform.x,
          width: baselines?.width?.extent ?? input.transform.width,
          y: baselines?.height?.position ?? input.transform.y,
          height: baselines?.height?.extent ?? input.transform.height,
        },
      };
      if (
        baselines?.width?.positionParentExtent === undefined &&
        baselines?.width?.extentParentExtent === undefined &&
        baselines?.height?.positionParentExtent === undefined &&
        baselines?.height?.extentParentExtent === undefined
      ) {
        const patch = resolveConstraints(old, current, [source]).get(input.id);
        if (patch) applyParticipantPatch(input, patch);
        continue;
      }
      const positionBasis = {
        width: baselines?.width?.positionParentExtent ?? old.width,
        height: baselines?.height?.positionParentExtent ?? old.height,
      };
      const extentBasis = {
        width: baselines?.width?.extentParentExtent ?? old.width,
        height: baselines?.height?.extentParentExtent ?? old.height,
      };
      const horizontalPosition =
        input.constraints.horizontal === 'max' ||
        input.constraints.horizontal === 'center' ||
        input.constraints.horizontal === 'scale';
      const verticalPosition =
        input.constraints.vertical === 'max' ||
        input.constraints.vertical === 'center' ||
        input.constraints.vertical === 'scale';
      const horizontalExtent =
        input.constraints.horizontal === 'stretch' ||
        input.constraints.horizontal === 'scale';
      const verticalExtent =
        input.constraints.vertical === 'stretch' ||
        input.constraints.vertical === 'scale';
      const positionsNeeded = horizontalPosition || verticalPosition;
      const primaryBasis = positionsNeeded ? positionBasis : extentBasis;
      const positions = resolveConstraints(primaryBasis, current, [source]);
      const sameExtentBasis =
        (!horizontalExtent || primaryBasis.width === extentBasis.width) &&
        (!verticalExtent || primaryBasis.height === extentBasis.height);
      const extents = sameExtentBasis
        ? positions
        : resolveConstraints(extentBasis, current, [source]);
      const positionPatch = positions.get(input.id);
      const extentPatch = extents.get(input.id);
      const patch = {
        ...(positionPatch?.x !== undefined
          ? { x: positionPatch.x }
          : baselines?.width?.positionParentExtent !== undefined
            ? { x: source.transform.x }
            : {}),
        ...(positionPatch?.y !== undefined
          ? { y: positionPatch.y }
          : baselines?.height?.positionParentExtent !== undefined
            ? { y: source.transform.y }
            : {}),
        ...(extentPatch?.width !== undefined
          ? { width: extentPatch.width }
          : baselines?.width?.extentParentExtent !== undefined
            ? { width: source.transform.width }
            : {}),
        ...(extentPatch?.height !== undefined
          ? { height: extentPatch.height }
          : baselines?.height?.extentParentExtent !== undefined
            ? { height: source.transform.height }
            : {}),
      };
      if (!Object.keys(patch).length) continue;
      applyParticipantPatch(input, patch);
    }
  }
  return plan;
}

const constraintsStage: GeometryStage = {
  name: 'constraints',
  project: (context) => drainSteps(constraintsSteps(context, NEVER_PAUSE)),
  projectSteps: constraintsSteps,
};

function* autoFitSteps(
  context: GeometryStageContext,
  pause: GeometryStepPause,
): Generator<void, SceneGeometryPlan, void> {
  const { read } = context;
  const plan = new Map<string, NodeComponentOverride>();
  // Parent fits must include resolved child bounds and compensated positions
  // from earlier in this bottom-up walk.
  const effective = patchedGeometryRead(read, plan);
  for (const id of resolvedAffectedIds(context, 'bottom-up')) {
    if (pause()) yield;
    const node = effective.getNode(id);
    if (!node || !canAutoFitChildren(node)) continue;
    const childIds = effective.getChildIds(id);
    const children = childIds.flatMap((childId) => {
      const child = effective.getNode(childId);
      return child ? [child] : [];
    });
    const projection = projectAutoFitContainer(node, children);
    if (!projection) continue;
    if (context.reportOutput) {
      const axes = [
        ['inline', 'width', 'x'],
        ['block', 'height', 'y'],
      ] as const;
      const boundsInputs = axes.map(([axis]) => [
        { nodeId: id, quantity: `allocated-${axis}` } as const,
        ...children.flatMap((child) => {
          const affine = transformAffine(child.components.transform);
          const other = axis === 'inline' ? 'block' : 'inline';
          const coupled = axis === 'inline' ? affine.c !== 0 : affine.b !== 0;
          return [
            { nodeId: child.id, quantity: `allocated-${axis}` } as const,
            { nodeId: child.id, quantity: `position-${axis}` } as const,
            { nodeId: child.id, quantity: `reservation-${axis}` } as const,
            ...(coupled
              ? [
                  {
                    nodeId: child.id,
                    quantity: `allocated-${other}`,
                  } as const,
                ]
              : []),
          ];
        }),
      ]);
      const affine = transformAffine(node.components.transform);
      for (const [index, [axis, dimension, position]] of axes.entries()) {
        const inputs = boundsInputs[index]!;
        // Child corner bounds use affine dimensions. Wrapper placement maps
        // their new centre through its OLD affine, coupling both bounds and
        // old extents only where the corresponding matrix coefficient does.
        const coupled = axis === 'inline' ? affine.c !== 0 : affine.b !== 0;
        reportFields(context.reportOutput, id, [dimension], inputs);
        reportFields(
          context.reportOutput,
          id,
          [position],
          [
            ...inputs,
            { nodeId: id, quantity: `position-${axis}` },
            ...(coupled ? boundsInputs[1 - index]! : []),
          ],
        );
        for (const child of children)
          reportFields(context.reportOutput, child.id, [position], inputs);
      }
    }
    applyAutoFitProjection(node, children, projection, (target, transform) =>
      setDesiredTransform(plan, target.id, transform),
    );
  }
  return plan;
}

const autoFitStage: GeometryStage = {
  name: 'auto-fit',
  project: (context) => drainSteps(autoFitSteps(context, NEVER_PAUSE)),
  projectSteps: autoFitSteps,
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
        projectSteps(context: GeometryStageContext, pause: GeometryStepPause) {
          return stage.projectSteps!({ ...context, environment }, pause);
        },
      }),
    ),
  );
}

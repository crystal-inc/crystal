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
import { transformAffine } from '@repo/engine/geometry';
import type { NodeComponentOverride } from '../../core/PresenceProvider';
import { TextLayoutMetricsError } from '../../text-metrics/types';
import type { FlatTextEmptyParagraphStyle } from '../../render-core/readback/flattenTextDoc';
import {
  tryMeasureTextIntrinsic,
  textBoxFromMetrics,
  textMetricsResourceVersion,
} from './textIntrinsicSize';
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
  GeometryOutputScope,
  GeometryTransformField,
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
 * - **Measurement precision follows the commit policy.** Native Flex retains
 *   fractional extents and positions. Elsewhere the lower bound is restored:
 *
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
    if (!textLayoutMetrics) {
      if (context.deferOutput)
        for (const id of context.affectedIds) {
          const node = read.getNode(id);
          if (node && hasComponent(node, 'text')) context.deferOutput(id);
        }
      return plan;
    }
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
        metrics = tryMeasureTextIntrinsic(
          textLayoutMetrics,
          id,
          node.components.text,
          transform,
          activeProperties ? caretParagraphStyle(activeProperties) : undefined,
          context.textMeasurementAdmission,
        );
      } catch (error) {
        // An unavailable provider leaves the box untouched. An answer for a
        // different revision or any other defect must still escape.
        if (!(error instanceof TextLayoutMetricsError)) throw error;
      }
      if (metrics === undefined) {
        context.deferOutput?.(id);
        continue;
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
  },
};

export function projectAutoLayout(
  read: GeometryReadView,
  frameIds: readonly string[],
  environment?: GeometryProjectionEnvironment,
  textLayoutMetrics: GeometryStageContext['textLayoutMetrics'] = null,
  activeTextCreationProperties?: GeometryStageContext['activeTextCreationProperties'],
  textMeasurementAdmission?: TextMeasurementAdmission,
  reportOutput?: GeometryStageContext['reportOutput'],
  deferOutput?: GeometryStageContext['deferOutput'],
  baselineResource?: GeometryStageContext['baselineResource'],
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
    reportOutput,
    deferOutput,
    baselineResource,
  );
}

function projectOrderedAutoLayout(
  read: GeometryReadView,
  frames: readonly string[],
  environment?: GeometryProjectionEnvironment,
  textLayoutMetrics: TextLayoutMetricsProvider | null = null,
  activeTextCreationProperties?: GeometryStageContext['activeTextCreationProperties'],
  textMeasurementAdmission?: TextMeasurementAdmission,
  reportOutput?: GeometryStageContext['reportOutput'],
  deferOutput?: GeometryStageContext['deferOutput'],
  baselineResource?: GeometryStageContext['baselineResource'],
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
      context.reportOutput,
      context.deferOutput,
      context.baselineResource,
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
        (previous.width === current.width &&
          previous.height === current.height &&
          (!context.constraintBaselines?.size ||
            !baseRead
              .getChildIds(id)
              .some((childId) => context.constraintBaselines?.has(childId))))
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
            reportFields(context.reportOutput, child.id, fields, [
              { nodeId: id, quantity: `allocated-${axis}` },
              { nodeId: child.id, quantity: `allocated-${axis}` },
              { nodeId: child.id, quantity: `position-${axis}` },
            ]);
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
          for (const [childId, patch] of resolveConstraints(old, current, [
            source,
          ])) {
            const child = read.getNode(childId);
            if (child)
              setDesiredTransform(plan, childId, {
                ...child.components.transform,
                ...patch,
              });
          }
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
        const child = read.getNode(input.id);
        if (child)
          setDesiredTransform(plan, input.id, {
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

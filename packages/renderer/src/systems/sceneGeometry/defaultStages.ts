import {
  getAutoLayoutConfig,
  getParentingConfig,
  hasComponent,
  type TextCreationProperties,
  type TransformComponent,
} from '@repo/engine/nodes';
import {
  getNodeConstraints,
  hasAutoLayout,
  resolveAutoLayout,
  resolveConstraints,
  type ConstraintChildInput,
  type LayoutChildInput,
} from '@repo/engine/layout';
import type { NodeComponentOverride } from '../../core/PresenceProvider';
import { getActiveTextLayoutMetricsProvider } from '../../text-metrics/activeTextLayoutMetricsProvider';
import { TextLayoutMetricsError } from '../../text-metrics/types';
import type { FlatTextEmptyParagraphStyle } from '../../render-core/readback/flattenTextDoc';
import { measureTextIntrinsic, textBoxFromMetrics } from './textIntrinsicSize';
import { resolveAutoLayoutBaselineOffset } from '../autoLayoutBaseline';
import {
  geometryDepth,
  geometryValueEqual,
  orderedGeometryIds,
  patchedGeometryRead,
} from './readPlan';
import { projectAutoFitContainer } from '../../rendering/helpers/autoFit';
import type {
  GeometryStageContext,
  GeometryReadView,
  GeometryStage,
  SceneGeometryPlan,
} from './types';
import type { GeometryProjectionEnvironment } from '../../geometry-projection/environment';
import type { TextMeasurementAdmission } from '../../text-metrics/types';

function setDesiredTransform(
  plan: Map<string, NodeComponentOverride>,
  id: string,
  transform: TransformComponent,
): void {
  plan.set(id, { ...plan.get(id), transform });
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
 * Size every non-fixed text node from the canonical measurement — the same
 * SkParagraph layout that paints the glyphs — in the frame the change lands.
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
    const { read, affectedIds, activeTextCreationProperties, environment } =
      context;
    const plan = new Map<string, NodeComponentOverride>();
    const provider =
      environment?.textLayoutMetrics ?? getActiveTextLayoutMetricsProvider();
    if (!provider) return plan;
    for (const id of orderedGeometryIds(
      read,
      affectedIds,
      'bottom-up',
      environment?.compareCodeUnits,
    )) {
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
        ({ metrics } = measureTextIntrinsic(
          provider,
          id,
          node.components.text,
          transform,
          activeProperties ? caretParagraphStyle(activeProperties) : undefined,
          context.textMeasurementAdmission,
        ));
      } catch (error) {
        // "The provider could not answer" is the ONE failure this stage
        // absorbs, and it absorbs it exactly the way it absorbs having no
        // provider at all: leave the box alone this frame. Anything else — a
        // measurement of the WRONG state above all — escapes, because a box
        // written from it would be wrong in a way nothing downstream could
        // attribute, and a thrown frame is cheaper to find than that.
        if (error instanceof TextLayoutMetricsError) {
          // Once the aggregate pass ceiling is crossed, stop before flattening
          // any remaining nodes. The admitted prefix may still commit, while
          // every remaining box stays untouched and the projection result
          // carries the typed limit diagnostic created by the shared ledger.
          if (error.kind === 'measurement-limit-exceeded') break;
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
  activeTextCreationProperties?: GeometryStageContext['activeTextCreationProperties'],
  textMeasurementAdmission?: TextMeasurementAdmission,
): SceneGeometryPlan {
  const plan = new Map<string, NodeComponentOverride>();
  const effective = patchedGeometryRead(read, plan);
  const frames = [...new Set(frameIds)].sort(
    (left, right) =>
      geometryDepth(read, right) - geometryDepth(read, left) ||
      (
        environment?.compareCodeUnits ??
        ((leftId, rightId) => leftId.localeCompare(rightId))
      )(left, right),
  );

  for (const frameId of frames) {
    const frame = effective.getNode(frameId);
    const layout = frame?.components.children?.layout;
    if (!frame || !layout) continue;
    const wantsBaseline =
      layout.mode === 'horizontal' && layout.crossAxisAlign === 'baseline';
    const children: LayoutChildInput[] = [];
    for (const childId of effective.getChildIds(frameId)) {
      const child = effective.getNode(childId);
      if (!child || !getAutoLayoutConfig(child).participates) continue;
      const input: LayoutChildInput = {
        id: childId,
        transform: child.components.transform,
        layoutChild: child.components.layoutChild,
      };
      if (wantsBaseline && !textMeasurementAdmission?.exhausted) {
        // The caret style goes with the node id it belongs to, so the baseline
        // oracle builds the SAME measurement request the sizing stage built
        // for this node — a cache hit on one revision, not a second layout.
        const activeProperties =
          activeTextCreationProperties?.nodeId === childId
            ? activeTextCreationProperties.value
            : undefined;
        const baseline = resolveAutoLayoutBaselineOffset(
          child,
          environment,
          activeProperties ? caretParagraphStyle(activeProperties) : undefined,
          textMeasurementAdmission,
        );
        if (baseline !== null && baseline !== undefined)
          input.baselineOffset = baseline;
      }
      children.push(input);
    }
    const { frameSize, children: positions } = resolveAutoLayout(
      frame.components.transform,
      layout,
      children,
    );
    const frameTransform = frame.components.transform;
    if (
      frameTransform.width !== frameSize.width ||
      frameTransform.height !== frameSize.height
    ) {
      setDesiredTransform(plan, frameId, { ...frameTransform, ...frameSize });
    }
    for (const [childId, position] of positions) {
      const child = effective.getNode(childId);
      if (!child) continue;
      const current = child.components.transform;
      if (!geometryValueEqual(current, { ...current, ...position })) {
        setDesiredTransform(plan, childId, { ...current, ...position });
      }
    }
  }
  return plan;
}

const autoLayoutStage: GeometryStage = {
  name: 'auto-layout',
  project(context) {
    const { read, affectedIds, environment, activeTextCreationProperties } =
      context;
    return projectAutoLayout(
      read,
      orderedGeometryIds(
        read,
        affectedIds,
        'bottom-up',
        environment?.compareCodeUnits,
      ),
      environment,
      activeTextCreationProperties,
      context.textMeasurementAdmission,
    );
  },
};

const groupResizeStage: GeometryStage = {
  name: 'group-resize',
  project(context) {
    const { baseRead, read, affectedIds, environment } = context;
    const plan = new Map<string, NodeComponentOverride>();
    for (const id of orderedGeometryIds(
      read,
      affectedIds,
      'top-down',
      environment?.compareCodeUnits,
    )) {
      const group = read.getNode(id);
      const baseGroup = baseRead.getNode(id);
      if (!group || !baseGroup || !getParentingConfig(group).boxless) continue;
      const parent = group.parentId ? read.getNode(group.parentId) : undefined;
      const parentLayout = parent?.components.children?.layout;
      const childLayout = group.components.layoutChild;
      if (!parentLayout || !childLayout || childLayout.isAbsolute) continue;
      const primaryIsWidth = parentLayout.mode === 'horizontal';
      const fillWidth = primaryIsWidth
        ? childLayout.sizingAlongPrimary === 'fill'
        : childLayout.sizingAlongCross === 'fill';
      const fillHeight = primaryIsWidth
        ? childLayout.sizingAlongCross === 'fill'
        : childLayout.sizingAlongPrimary === 'fill';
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
    const { baseRead, read, affectedIds, previousContainerSizes, environment } =
      context;
    const plan = new Map<string, NodeComponentOverride>();
    for (const id of orderedGeometryIds(
      read,
      affectedIds,
      'top-down',
      environment?.compareCodeUnits,
    )) {
      const frame = read.getNode(id);
      if (
        !frame ||
        !getParentingConfig(frame).acceptsChildren ||
        hasAutoLayout(frame)
      )
        continue;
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
        if (!child) continue;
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
    const { read, affectedIds, environment } = context;
    const plan = new Map<string, NodeComponentOverride>();
    for (const id of orderedGeometryIds(
      read,
      affectedIds,
      'bottom-up',
      environment?.compareCodeUnits,
    )) {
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

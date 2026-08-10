import {
  getAutoFitPadding,
  getAutoLayoutConfig,
  getParentingConfig,
  hasComponent,
  isAutoFittingContainer,
  type TextComponent,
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
import { hasMultipleVariants } from '@repo/engine/scene';
import type { NodeComponentOverride } from '../../core/PresenceProvider';
import { layoutTextDoc } from '../../shapes/text/layout';
import { logicalToPhysical } from '../../shapes/text/logicalToPhysical';
import type { LayoutResult, LineHeightValue } from '../../shapes/text/types';
import { resolveAutoLayoutBaselineOffset } from '../autoLayoutBaseline';
import {
  geometryDepth,
  geometryValueEqual,
  orderedGeometryIds,
  patchedGeometryRead,
} from './readPlan';
import type {
  GeometryReadView,
  GeometryStage,
  SceneGeometryPlan,
} from './types';

function setDesiredTransform(
  plan: Map<string, NodeComponentOverride>,
  id: string,
  transform: TransformComponent,
): void {
  plan.set(id, { ...plan.get(id), transform });
}

function physicalTextSize(
  text: TextComponent,
  transform: TransformComponent,
  emptyDocumentStyle?: {
    readonly fontSize: number;
    readonly lineHeight: LineHeightValue;
  },
): { width: number; height: number; singleLineHeight: number } {
  const layout = layoutTextDoc(text.doc, {
    boxWidth: transform.width,
    boxHeight: transform.height,
    autoResize: text.autoResize,
    verticalAlign: text.verticalAlign,
    textTruncation: text.textTruncation,
    maxLines: text.maxLines,
    emptyDocumentStyle,
  });
  const toPhysical = (
    inlineSize: number,
    blockSize: number,
    writingMode: LayoutResult['writingMode'],
  ) => {
    const rect = logicalToPhysical({
      inlineStart: 0,
      blockStart: 0,
      inlineSize,
      blockSize,
      writingMode,
      containerInlineSize: inlineSize,
    });
    return { width: rect.width, height: rect.height };
  };
  const both = toPhysical(
    layout.inlineSize,
    layout.blockSize,
    layout.writingMode,
  );
  const firstLine = layout.lines[0]?.blockSize ?? layout.blockSize;
  const single = toPhysical(layout.inlineSize, firstLine, layout.writingMode);
  return {
    width: both.width,
    height: both.height,
    singleLineHeight: single.height,
  };
}

const textIntrinsicStage: GeometryStage = {
  name: 'text-intrinsic',
  project({ read, affectedIds, activeTextCreationProperties }) {
    const plan = new Map<string, NodeComponentOverride>();
    for (const id of orderedGeometryIds(read, affectedIds, 'bottom-up')) {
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
      const measured = physicalTextSize(
        node.components.text,
        transform,
        activeProperties
          ? {
              fontSize: activeProperties.fontSize,
              lineHeight: activeProperties.lineHeight,
            }
          : undefined,
      );
      let width = transform.width;
      let height = transform.height;
      if (node.components.text.autoResize === 'auto-both') {
        width = measured.width;
        height = measured.height;
      } else if (node.components.text.autoResize === 'auto-height') {
        height = measured.height;
      } else {
        width = measured.width;
        height = measured.singleLineHeight;
      }
      const ownsIntrinsicWidth =
        node.components.text.autoResize === 'auto-both' ||
        node.components.text.autoResize === 'auto-width';
      if (ownsIntrinsicWidth) {
        // The measured advance is a lower bound. Ceil fractional widths so
        // the content-driven box can never end up narrower than its glyphs.
        width = Math.ceil(width);
      } else {
        width = Math.round(width);
      }
      // Every non-fixed text mode owns its measured height. Ceil it for the
      // same reason: the integer box must contain the complete line block.
      height = Math.ceil(height);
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
): SceneGeometryPlan {
  const plan = new Map<string, NodeComponentOverride>();
  const effective = patchedGeometryRead(read, plan);
  const frames = [...new Set(frameIds)].sort(
    (left, right) =>
      geometryDepth(read, right) - geometryDepth(read, left) ||
      left.localeCompare(right),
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
      if (wantsBaseline) {
        const baseline = resolveAutoLayoutBaselineOffset(child);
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
  project({ read, affectedIds }) {
    return projectAutoLayout(
      read,
      orderedGeometryIds(read, affectedIds, 'bottom-up'),
    );
  },
};

const groupResizeStage: GeometryStage = {
  name: 'group-resize',
  project({ baseRead, read, affectedIds }) {
    const plan = new Map<string, NodeComponentOverride>();
    for (const id of orderedGeometryIds(read, affectedIds, 'top-down')) {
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
  project({ baseRead, read, affectedIds, previousContainerSizes }) {
    const plan = new Map<string, NodeComponentOverride>();
    for (const id of orderedGeometryIds(read, affectedIds, 'top-down')) {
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
  project({ read, affectedIds }) {
    const plan = new Map<string, NodeComponentOverride>();
    const getChildren = (parentId: string) =>
      read
        .getChildIds(parentId)
        .flatMap((childId) => {
          const child = read.getNode(childId);
          return child ? [child] : [];
        });
    for (const id of orderedGeometryIds(read, affectedIds, 'bottom-up')) {
      const node = read.getNode(id);
      if (
        !node ||
        !isAutoFittingContainer(node) ||
        !hasComponent(node, 'children')
      )
        continue;
      const childIds = read.getChildIds(id);
      if (childIds.length === 0) continue;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const childId of childIds) {
        const child = read.getNode(childId);
        if (!child) continue;
        const transform = child.components.transform;
        minX = Math.min(minX, transform.x);
        minY = Math.min(minY, transform.y);
        maxX = Math.max(maxX, transform.x + transform.width);
        maxY = Math.max(maxY, transform.y + transform.height);
      }
      if (!Number.isFinite(minX)) continue;
      const padding =
        hasComponent(node, 'componentSet') &&
        !hasMultipleVariants(id, getChildren)
          ? 0
          : getAutoFitPadding(node);
      const offsetX = minX - padding;
      const offsetY = minY - padding;
      const transform = node.components.transform;
      const width = maxX - minX + padding * 2;
      const height = maxY - minY + padding * 2;
      if (
        offsetX !== 0 ||
        offsetY !== 0 ||
        transform.width !== width ||
        transform.height !== height
      ) {
        setDesiredTransform(plan, id, {
          ...transform,
          x: transform.x + offsetX,
          y: transform.y + offsetY,
          width,
          height,
        });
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

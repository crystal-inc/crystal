import type { StrokeWeight } from '@repo/paint';
import { expandCornerValue, expandSideValue } from '@repo/shared';
import {
  decomposeAffine,
  mapAffinePoint,
  type Affine2D,
} from '../geometry/affine';
import type {
  BaseNode,
  ConstraintsComponent,
  TextComponent,
} from '../nodes/types';
import {
  getGeometryConfig,
  getParentingConfig,
} from '../nodes/typeConfig/accessors';
import { canonicalizeFlexState } from '../layout/flex/canonicalizeFlexState';
import { resolveFlexLayout } from '../layout/flex/resolveFlexLayout';
import type { HtmlExportWarning } from './types';
import { createRuntimeFlexState } from '../layout/flex/createAuthoredFlexState';
import type {
  AuthoredFlexItemState,
  AuthoredFlexState,
  FlexGeometry,
} from '../layout/flex/types';
import { getNodeConstraints } from '../layout/constraints';

export type ResponsiveItem = Omit<AuthoredFlexItemState, 'id' | 'geometry'>;
export interface ResponsiveNode {
  readonly key: string;
  readonly source: FlexGeometry;
  readonly affine: Affine2D;
  /** Layout order; DOM order independently preserves paint stacking. */
  readonly children: readonly string[];
  readonly flex?: Omit<AuthoredFlexState['container'], 'geometry'>;
  readonly item?: ResponsiveItem;
  readonly constraints: ConstraintsComponent;
  readonly constrainsChildren: boolean;
  readonly text?: Pick<TextComponent, 'autoResize'>;
  readonly paint?: {
    readonly primitive: 'rect' | 'ellipse' | 'scaled';
    readonly corners: {
      topLeft: number;
      topRight: number;
      bottomRight: number;
      bottomLeft: number;
    };
    readonly borders: readonly {
      weight: StrokeWeight;
      position: 'inside' | 'outside' | 'center';
    }[];
  };
}
export interface ResponsiveDocument {
  readonly nodes: readonly ResponsiveNode[];
  readonly roots: readonly string[];
  readonly width: number;
  readonly height: number;
}

/** Decode effective occurrences once; the emitted browser only receives plain data. */
export function captureResponsiveNode(
  key: string,
  node: BaseNode,
  affine: Affine2D,
  children: readonly { key: string; node: BaseNode }[],
): {
  node: ResponsiveNode;
  items: readonly ResponsiveItem[];
  warnings: readonly HtmlExportWarning[];
} {
  const t = node.components.transform;
  const center = mapAffinePoint(affine, { x: t.width / 2, y: t.height / 2 });
  const decomposition = decomposeAffine(affine);
  const source: FlexGeometry = {
    x: center.x - t.width / 2,
    y: center.y - t.height / 2,
    width: t.width,
    height: t.height,
    rotation: decomposition.rotation,
    skew: decomposition.skew,
    flipHorizontal: decomposition.scaleX < 0,
  };
  const authored = createRuntimeFlexState(
    node,
    children.map((child) => child.node),
    {
      surface: 'html-preview',
      revision: 'current',
    },
  );
  const flex = authored
    ? (({ geometry: _geometry, ...layout }) => layout)(authored.container)
    : undefined;
  const primitive = getGeometryConfig(node).primitive;
  const warnings: HtmlExportWarning[] = [];
  if (authored) {
    const canonical = canonicalizeFlexState({
      ...authored,
      items: authored.items.map((item, index) => ({
        ...item,
        id: children[index]!.key,
      })),
    });
    if (
      canonical.diagnostics.length ||
      resolveFlexLayout(canonical.state).diagnostics.length
    )
      warnings.push({
        nodeId: node.id,
        code: 'responsive-layout-unsupported',
        detail:
          'This layout retains its captured child geometry because its configuration is unsupported by the native Flex solver',
      });
  }
  if (
    Math.abs(Math.abs(decomposition.scaleX) - 1) > 0.000001 ||
    Math.abs(decomposition.scaleY - 1) > 0.000001
  )
    warnings.push({
      nodeId: node.id,
      code: 'responsive-transform-scaled',
      detail:
        'Scaled occurrence paint is preserved; responsive flow uses its unscaled box reservation',
    });
  if (
    getParentingConfig(node).boxless &&
    (node.components.layoutChild?.sizing.horizontal === 'fill' ||
      node.components.layoutChild?.sizing.vertical === 'fill')
  )
    warnings.push({
      nodeId: node.id,
      code: 'responsive-group-fill-unsupported',
      detail:
        'Fill groups retain their captured descendant geometry during responsive resizing',
    });
  if (
    primitive === 'path' ||
    primitive === 'polyline' ||
    primitive === 'radial'
  )
    warnings.push({
      nodeId: node.id,
      code: 'responsive-vector-scaled',
      detail:
        'Vector paint scales from its captured silhouette when its box resizes',
    });
  return {
    warnings,
    node: {
      key,
      source,
      affine,
      children: children.map((child) => child.key),
      ...(flex ? { flex } : {}),
      constraints: getNodeConstraints(node),
      constrainsChildren: getParentingConfig(node).constrainsChildren,
      ...(node.components.text
        ? { text: { autoResize: node.components.text.autoResize } }
        : {}),
      paint: {
        primitive:
          primitive === 'rect' || primitive === 'ellipse'
            ? primitive
            : 'scaled',
        corners: node.components.cornerRadius
          ? expandCornerValue(node.components.cornerRadius.cornerRadius)
          : { topLeft: 0, topRight: 0, bottomRight: 0, bottomLeft: 0 },
        borders: (node.components.strokes?.strokes ?? [])
          .filter(
            (stroke) =>
              primitive === 'rect' &&
              stroke.visible &&
              stroke.weight.kind === 'per-side' &&
              Object.values(expandSideValue(stroke.weight)).some(
                (width) => width !== 0,
              ) &&
              (stroke.paint.type === 'solid' ||
                stroke.paint.type === 'linear-gradient' ||
                stroke.paint.type === 'radial-gradient'),
          )
          .map(({ weight, position }) => ({ weight, position })),
      },
    },
    items:
      authored?.items.map(
        ({ id: _id, geometry: _itemGeometry, ...item }) => item,
      ) ?? [],
  };
}

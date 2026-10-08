import { PenpotImportError } from './PenpotImportError';
import type {
  ImportWarning,
  SourceImportIR,
  SourceImportPage,
} from '@repo/engine/import';
import {
  createNode,
  type BaseNode,
  type ConstraintValue,
  type NodeType,
} from '@repo/engine/nodes';
import {
  BLEND_MODES,
  cssToRgba,
  solidFill,
  type BlendMode,
  type Stroke,
} from '@repo/paint';
import { perCornerValue, uniformValue } from '@repo/shared';
import type { GeometryProjectionEnvironment } from '@repo/renderer/geometry-projection';
import type {
  NormalizedPenpotAutoLayout,
  PenpotAlignment,
  PenpotAlignSelf,
  PenpotDistribution,
  PenpotNumber,
  PenpotSizing,
} from './normalizeAutoLayout';
import { normalizePenpotAutoLayout } from './normalizeAutoLayout';
import type {
  ParsedPenpotFile,
  ParsedPenpotPage,
  ParsedPenpotShape,
} from './parsePenpotFile';
import { settlePenpotAutoLayout } from './settleAutoLayout';

const PENPOT_ROOT_ID = '00000000-0000-0000-0000-000000000000';

function warning(
  warnings: ImportWarning[],
  feature: string,
  reason: string,
  nodeId?: string,
): void {
  warnings.push({ ...(nodeId ? { nodeId } : {}), feature, reason });
}

function finite(value: unknown, fallback: number, label: string): number {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new PenpotImportError(
      'invalid-design',
      `Invalid .penpot file: ${label} must be a finite number`,
    );
  }
  return Object.is(value, -0) ? 0 : value;
}

function recordNumber(
  value: Readonly<Record<string, unknown>> | undefined,
  field: string,
  fallback = 0,
): PenpotNumber {
  return finite(value?.[field], fallback, field);
}

function mapType(shape: ParsedPenpotShape): NodeType {
  switch (shape.type) {
    case 'frame':
      return 'frame';
    case 'group':
      return 'group';
    case 'rect':
      return 'rect';
    case 'circle':
      return 'ellipse';
    case 'text':
      return 'text';
    case 'image':
      return 'image';
    case 'path':
    case 'bool':
    case 'svg-raw':
      return 'path';
    default:
      throw new PenpotImportError(
        'invalid-design',
        `Invalid .penpot file: unsupported shape type ${JSON.stringify(shape.type)}`,
      );
  }
}

function sourceSizing(value: unknown, label: string): PenpotSizing {
  if (value === undefined) return 'fix';
  if (value === 'fill' || value === 'auto' || value === 'fix') return value;
  throw new PenpotImportError(
    'invalid-design',
    `Invalid .penpot file: ${label} has unsupported value ${JSON.stringify(value)}`,
  );
}

function sourceAlignment(
  value: unknown,
  fallback: PenpotAlignment,
  label: string,
): PenpotAlignment {
  if (value === undefined) return fallback;
  return value === 'start' ||
    value === 'center' ||
    value === 'end' ||
    value === 'stretch'
    ? value
    : (() => {
        throw new PenpotImportError(
          'invalid-design',
          `Invalid .penpot file: ${label} has unsupported value ${JSON.stringify(value)}`,
        );
      })();
}

function sourceAlignSelf(value: unknown, label: string): PenpotAlignSelf {
  if (value === undefined) return 'auto';
  return value === 'start' ||
    value === 'center' ||
    value === 'end' ||
    value === 'stretch'
    ? value
    : (() => {
        throw new PenpotImportError(
          'invalid-design',
          `Invalid .penpot file: ${label} has unsupported value ${JSON.stringify(value)}`,
        );
      })();
}

function sourceDistribution(
  value: unknown,
  fallback: PenpotDistribution,
  label: string,
): PenpotDistribution {
  if (value === undefined) return fallback;
  switch (value) {
    case 'space-between':
      return 'between';
    case 'space-around':
      return 'around';
    case 'space-evenly':
      return 'evenly';
    case 'start':
      return 'start';
    case 'center':
      return 'center';
    case 'end':
      return 'end';
    case 'stretch':
      return 'stretch';
    default:
      throw new PenpotImportError(
        'invalid-design',
        `Invalid .penpot file: ${label} has unsupported value ${JSON.stringify(value)}`,
      );
  }
}

function childIdsByParent(
  nodes: readonly BaseNode[],
): ReadonlyMap<string, readonly string[]> {
  return new Map(
    nodes.map((parent) => [
      parent.id,
      nodes
        .filter((node) => node.parentId === parent.id)
        .map((node) => node.id),
    ]),
  );
}

function penpotColor(
  raw: string,
  opacity: number,
  feature: 'Fill' | 'Stroke',
  index: number,
  nodeId: string,
  warnings: ImportWarning[],
) {
  const color = cssToRgba(raw);
  if (!color) {
    warning(
      warnings,
      feature,
      `Penpot ${feature.toLowerCase()} ${index + 1} has an invalid color and was dropped`,
      nodeId,
    );
    return undefined;
  }
  return { ...color, a: opacity };
}

function convertSolidFills(
  rawFills: readonly unknown[] | undefined,
  node: BaseNode,
  warnings: ImportWarning[],
): void {
  if (!rawFills) return;
  if (!node.components.fills) {
    if (rawFills.length > 0) {
      warning(
        warnings,
        'Fill',
        'Penpot paint on a box-less container was dropped',
        node.id,
      );
    }
    return;
  }
  const fills = rawFills.flatMap((raw, index) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      warning(
        warnings,
        'Fill',
        `Penpot fill ${index + 1} was malformed and dropped`,
        node.id,
      );
      return [];
    }
    const fill = raw as Record<string, unknown>;
    if (typeof fill.fillColor !== 'string') {
      warning(
        warnings,
        'Fill',
        `Penpot fill ${index + 1} is not a solid color and was dropped`,
        node.id,
      );
      return [];
    }
    const opacity = finite(
      fill.fillOpacity,
      1,
      `shape ${node.id} fill opacity`,
    );
    const color = penpotColor(
      fill.fillColor,
      opacity,
      'Fill',
      index,
      node.id,
      warnings,
    );
    return color ? [solidFill(color)] : [];
  });
  node.components.fills = { fills };
}

function convertSolidStrokes(
  rawStrokes: readonly unknown[] | undefined,
  node: BaseNode,
  warnings: ImportWarning[],
): void {
  if (!rawStrokes) return;
  if (!node.components.strokes) {
    if (rawStrokes.length > 0) {
      warning(
        warnings,
        'Stroke',
        'Penpot stroke on a box-less container was dropped',
        node.id,
      );
    }
    return;
  }
  const strokes = rawStrokes.flatMap((raw, index): Stroke[] => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      warning(
        warnings,
        'Stroke',
        `Penpot stroke ${index + 1} was malformed and dropped`,
        node.id,
      );
      return [];
    }
    const stroke = raw as Record<string, unknown>;
    if (typeof stroke.strokeColor !== 'string') {
      warning(
        warnings,
        'Stroke',
        `Penpot stroke ${index + 1} is not a solid color and was dropped`,
        node.id,
      );
      return [];
    }
    const weight = finite(
      stroke.strokeWidth,
      1,
      `shape ${node.id} stroke width`,
    );
    const position =
      stroke.strokeAlignment === 'inner'
        ? 'inside'
        : stroke.strokeAlignment === 'outer'
          ? 'outside'
          : 'center';
    const style = stroke.strokeStyle;
    if (
      style !== undefined &&
      style !== 'solid' &&
      style !== 'dashed' &&
      style !== 'dotted'
    ) {
      warning(
        warnings,
        'Stroke',
        `Penpot stroke style ${JSON.stringify(style)} became solid`,
        node.id,
      );
    }
    const color = penpotColor(
      stroke.strokeColor,
      finite(stroke.strokeOpacity, 1, `shape ${node.id} stroke opacity`),
      'Stroke',
      index,
      node.id,
      warnings,
    );
    if (!color) return [];
    return [
      {
        paint: {
          type: 'solid',
          color,
        },
        weight: uniformValue(weight),
        opacity: 1,
        position,
        visible: stroke.hidden !== true,
        ...(style === 'dashed'
          ? { dashPattern: [weight * 2, weight] }
          : style === 'dotted'
            ? {
                dashPattern: [0, weight * 2],
                dashCap: 'round' as const,
              }
            : {}),
      },
    ];
  });
  node.components.strokes = { strokes };
}

function inspectPenpotTransform(
  shape: ParsedPenpotShape,
  warnings: ImportWarning[],
): void {
  const raw = shape.transform as unknown;
  if (raw === undefined) return;
  const matrix = Array.isArray(raw)
    ? [...raw]
    : typeof raw === 'object' && raw !== null
      ? [
          (raw as Record<string, unknown>).a,
          (raw as Record<string, unknown>).b,
          (raw as Record<string, unknown>).c,
          (raw as Record<string, unknown>).d,
          (raw as Record<string, unknown>).e,
          (raw as Record<string, unknown>).f,
        ]
      : [];
  if (
    matrix.length !== 6 ||
    matrix.some((value) => typeof value !== 'number' || !Number.isFinite(value))
  ) {
    throw new PenpotImportError(
      'invalid-design',
      `Invalid .penpot file: shape ${shape.id}.transform must be a finite matrix`,
    );
  }
  const [a, b, c, d, e, f] = matrix as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const rotation = finite(shape.rotation, 0, `shape ${shape.id}.rotation`);
  const radians = (rotation * Math.PI) / 180;
  const close = (left: number, right: number): boolean =>
    Math.abs(left - right) <= 1e-6;
  const linearPartIsAuthoredRotation =
    close(a, Math.cos(radians)) &&
    close(b, Math.sin(radians)) &&
    close(c, -Math.sin(radians)) &&
    close(d, Math.cos(radians));
  const hasUnexplainedTranslation =
    close(rotation, 0) && (!close(e, 0) || !close(f, 0));
  if (
    (linearPartIsAuthoredRotation && !hasUnexplainedTranslation) ||
    shape.flipX === true ||
    shape.flipY === true
  ) {
    return;
  }
  warning(
    warnings,
    'Transform',
    'Penpot affine skew, scale, or matrix translation is not converted exactly; x/y/size/rotation snapshot geometry was retained',
    shape.id,
  );
}

function mapConstraint(
  raw: string | undefined,
  axis: 'horizontal' | 'vertical',
  nodeId: string,
  warnings: ImportWarning[],
): ConstraintValue {
  const values: Readonly<Record<string, ConstraintValue>> =
    axis === 'horizontal'
      ? {
          left: 'min',
          right: 'max',
          leftright: 'stretch',
          center: 'center',
          scale: 'scale',
        }
      : {
          top: 'min',
          bottom: 'max',
          topbottom: 'stretch',
          center: 'center',
          scale: 'scale',
        };
  if (raw === undefined) return 'min';
  const mapped = values[raw];
  if (mapped) return mapped;
  warning(
    warnings,
    'Constraints',
    `Unknown Penpot ${axis} constraint ${JSON.stringify(raw)} became start-pinned`,
    nodeId,
  );
  return 'min';
}

function mapBlendMode(
  raw: string | undefined,
  nodeId: string,
  warnings: ImportWarning[],
): BlendMode {
  if (raw === undefined || raw === 'normal') return 'normal';
  if ((BLEND_MODES as readonly string[]).includes(raw)) return raw as BlendMode;
  warning(
    warnings,
    'Blend mode',
    `Unknown Penpot blend mode ${JSON.stringify(raw)} became normal`,
    nodeId,
  );
  return 'normal';
}

function warnUnsupportedShapeFeatures(
  shape: ParsedPenpotShape,
  warnings: ImportWarning[],
): void {
  inspectPenpotTransform(shape, warnings);
  const fields = [
    ['shadow', shape.shadow],
    ['blur', shape.blur],
    ['background blur', shape.backgroundBlur],
    ['layout grid', shape.grids],
    ['prototype interaction', shape.interactions],
    ['export setting', shape.exports],
    ['applied token', shape.appliedTokens],
    ['plugin data', shape.pluginData],
  ] as const;
  for (const [feature, value] of fields) {
    const present = Array.isArray(value)
      ? value.length > 0
      : typeof value === 'object' && value !== null
        ? Object.keys(value).length > 0
        : value !== undefined && value !== null;
    if (present) {
      warning(
        warnings,
        feature,
        `Penpot ${feature} is not converted yet and was dropped`,
        shape.id,
      );
    }
  }
  if (shape.flipX === true || shape.flipY === true) {
    warning(
      warnings,
      'Transform',
      'Penpot reflected geometry is not converted yet; the unflipped bounds were retained',
      shape.id,
    );
  }
}

function convertBaseNodes(
  page: ParsedPenpotPage,
  warnings: ImportWarning[],
): {
  nodesById: Map<string, BaseNode>;
  sourceById: ReadonlyMap<string, ParsedPenpotShape>;
  roots: readonly string[];
} {
  const sourceById = new Map(page.shapes.map((shape) => [shape.id, shape]));
  const rootShape =
    sourceById.get(PENPOT_ROOT_ID) ??
    page.shapes.find((shape) => shape.parentId === shape.id);
  if (!rootShape)
    throw new PenpotImportError(
      'invalid-design',
      `Invalid .penpot file: page ${page.id} has no root frame`,
    );
  const nodesById = new Map<string, BaseNode>();
  const convert = (shape: ParsedPenpotShape): BaseNode => {
    const parent = sourceById.get(shape.parentId);
    const node = createNode(mapType(shape), {
      transform: {
        x:
          finite(shape.x, 0, `shape ${shape.id}.x`) -
          (shape.parentId === rootShape.id
            ? 0
            : finite(parent?.x, 0, `shape ${shape.parentId}.x`)),
        y:
          finite(shape.y, 0, `shape ${shape.id}.y`) -
          (shape.parentId === rootShape.id
            ? 0
            : finite(parent?.y, 0, `shape ${shape.parentId}.y`)),
        width: finite(shape.width, 0, `shape ${shape.id}.width`),
        height: finite(shape.height, 0, `shape ${shape.id}.height`),
        rotation: finite(shape.rotation, 0, `shape ${shape.id}.rotation`),
      },
      appearance: {
        visible: shape.hidden !== true,
        locked: shape.blocked === true,
        opacity: finite(shape.opacity, 1, `shape ${shape.id}.opacity`),
        blendMode: mapBlendMode(shape.blendMode, shape.id, warnings),
      },
    });
    node.id = shape.id;
    node.name = shape.name;
    node.parentId = shape.parentId === rootShape.id ? null : shape.parentId;
    convertSolidFills(shape.fills, node, warnings);
    convertSolidStrokes(shape.strokes, node, warnings);
    node.components.constraints = {
      horizontal: mapConstraint(
        shape.constraintsH,
        'horizontal',
        node.id,
        warnings,
      ),
      vertical: mapConstraint(
        shape.constraintsV,
        'vertical',
        node.id,
        warnings,
      ),
    };
    if (node.components.cornerRadius) {
      node.components.cornerRadius = {
        cornerRadius: perCornerValue({
          topLeft: finite(shape.r1, 0, `shape ${shape.id}.r1`),
          topRight: finite(shape.r2, 0, `shape ${shape.id}.r2`),
          bottomRight: finite(shape.r3, 0, `shape ${shape.id}.r3`),
          bottomLeft: finite(shape.r4, 0, `shape ${shape.id}.r4`),
        }),
      };
    }
    if (node.type === 'frame') {
      node.components.children = {
        ...node.components.children,
        clipContent: shape.showContent === false,
      };
    }
    warnUnsupportedShapeFeatures(shape, warnings);
    if (
      shape.type === 'path' ||
      shape.type === 'bool' ||
      shape.type === 'svg-raw'
    ) {
      warning(
        warnings,
        'Vector geometry',
        `Penpot ${shape.type} geometry imported as an empty path`,
        node.id,
      );
    }
    if (shape.type === 'text' && shape.content !== undefined) {
      warning(
        warnings,
        'Text',
        'Penpot rich text content is not converted yet; the text box imported empty',
        node.id,
      );
    }
    if (shape.type === 'image') {
      warning(
        warnings,
        'Image',
        'Penpot storage-object image resolution is not converted yet; the image box imported empty',
        node.id,
      );
    }
    if (shape.componentId || shape.componentFile || shape.shapeRef) {
      warning(
        warnings,
        'Component',
        'Penpot component identity is not converted yet; the layer imported detached',
        node.id,
      );
    }
    return node;
  };
  for (const shape of page.shapes) {
    if (shape.id === rootShape.id) continue;
    nodesById.set(shape.id, convert(shape));
  }
  const roots = (rootShape.shapes ?? []).filter((id) => nodesById.has(id));
  return { nodesById, sourceById, roots };
}

function orderParentsFirst(
  roots: readonly string[],
  nodesById: ReadonlyMap<string, BaseNode>,
  childOrderByParent: ReadonlyMap<string, readonly string[]>,
): BaseNode[] {
  const result: BaseNode[] = [];
  const seen = new Set<string>();
  const visit = (id: string): void => {
    if (seen.has(id)) return;
    const node = nodesById.get(id);
    if (!node)
      throw new PenpotImportError(
        'invalid-design',
        `Invalid .penpot file: child ${id} is missing`,
      );
    seen.add(id);
    result.push(node);
    for (const childId of childOrderByParent.get(id) ?? []) visit(childId);
  };
  for (const id of roots) visit(id);
  if (seen.size !== nodesById.size) {
    const missing = [...nodesById.keys()].find((id) => !seen.has(id));
    throw new PenpotImportError(
      'invalid-design',
      `Invalid .penpot file: shape ${missing ?? 'unknown'} is disconnected from the page root`,
    );
  }
  return result;
}

function normalizeFlexLayouts(
  page: ParsedPenpotPage,
  nodesById: Map<string, BaseNode>,
  sourceById: ReadonlyMap<string, ParsedPenpotShape>,
  childOrderByParent: Map<string, readonly string[]>,
  warnings: ImportWarning[],
): NormalizedPenpotAutoLayout[] {
  const layouts: NormalizedPenpotAutoLayout[] = [];
  const flexFrames = page.shapes
    .filter((shape) => shape.layout === 'flex')
    .reverse();
  for (const shape of page.shapes) {
    if (shape.layout === 'grid') {
      warning(
        warnings,
        'Auto layout grid',
        'Penpot Grid is outside the current Flex importer and was retained as snapshot geometry',
        shape.id,
      );
    } else if (shape.layout !== undefined && shape.layout !== 'flex') {
      warning(
        warnings,
        'Auto layout',
        `Unknown Penpot layout ${JSON.stringify(shape.layout)} was retained as snapshot geometry`,
        shape.id,
      );
    }
  }
  for (const shape of flexFrames) {
    const container = nodesById.get(shape.id);
    if (!container || container.type !== 'frame') {
      throw new PenpotImportError(
        'invalid-design',
        `Invalid .penpot file: Flex container ${shape.id} is not an importable frame`,
      );
    }
    const childIds = [...(shape.shapes ?? [])];
    const children = childIds.map((id) => {
      const source = sourceById.get(id);
      const node = nodesById.get(id);
      if (!source || !node)
        throw new PenpotImportError(
          'invalid-design',
          `Invalid .penpot file: Flex child ${id} is missing`,
        );
      const margin = source.layoutItemMargin;
      const simpleMargin = source.layoutItemMarginType !== 'multiple';
      const top = recordNumber(margin, 'm1');
      const right = recordNumber(margin, 'm2');
      return {
        node,
        bounds: { ...node.components.transform },
        horizontalSizing: sourceSizing(
          source.layoutItemHSizing,
          `shape ${id}.layoutItemHSizing`,
        ),
        verticalSizing: sourceSizing(
          source.layoutItemVSizing,
          `shape ${id}.layoutItemVSizing`,
        ),
        alignSelf: sourceAlignSelf(
          source.layoutItemAlignSelf,
          `shape ${id}.layoutItemAlignSelf`,
        ),
        absolute: source.layoutItemAbsolute === true,
        hidden: source.hidden === true,
        minWidth: source.layoutItemMinW,
        maxWidth: source.layoutItemMaxW,
        minHeight: source.layoutItemMinH,
        maxHeight: source.layoutItemMaxH,
        margin: {
          top,
          right,
          bottom: simpleMargin ? top : recordNumber(margin, 'm3'),
          left: simpleMargin ? right : recordNumber(margin, 'm4'),
        },
      };
    });
    const padding = shape.layoutPadding;
    const simplePadding = shape.layoutPaddingType === 'simple';
    const top = recordNumber(padding, 'p1');
    const right = recordNumber(padding, 'p2');
    const normalized = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container,
      source: {
        bounds: { ...container.components.transform },
        direction: (shape.layoutFlexDir ?? 'row') as never,
        wrap: (shape.layoutWrapType ?? 'nowrap') as never,
        justifyContent: sourceDistribution(
          shape.layoutJustifyContent,
          'start',
          `shape ${shape.id}.layoutJustifyContent`,
        ),
        alignItems: sourceAlignment(
          shape.layoutAlignItems,
          'start',
          `shape ${shape.id}.layoutAlignItems`,
        ),
        alignContent: sourceDistribution(
          shape.layoutAlignContent,
          'stretch',
          `shape ${shape.id}.layoutAlignContent`,
        ),
        horizontalSizing: sourceSizing(
          shape.layoutItemHSizing,
          `shape ${shape.id}.layoutItemHSizing`,
        ),
        verticalSizing: sourceSizing(
          shape.layoutItemVSizing,
          `shape ${shape.id}.layoutItemVSizing`,
        ),
        padding: {
          top,
          right,
          bottom: simplePadding ? top : recordNumber(padding, 'p3'),
          left: simplePadding ? right : recordNumber(padding, 'p4'),
        },
        gap: {
          row: recordNumber(shape.layoutGap, 'rowGap'),
          column: recordNumber(shape.layoutGap, 'columnGap'),
        },
      },
      order: childIds,
      children,
    });
    if (normalized.status !== 'normalized') {
      const detail = normalized.diagnostics
        .map((entry) => `${entry.field}: ${entry.reason}`)
        .join('; ');
      throw new PenpotImportError(
        'invalid-design',
        `Invalid .penpot file: Flex layout ${shape.id} could not normalize (${detail})`,
      );
    }
    nodesById.set(normalized.container.id, normalized.container);
    for (const child of normalized.children) nodesById.set(child.id, child);
    childOrderByParent.set(
      normalized.container.id,
      normalized.children.map((child) => child.id),
    );
    for (const diagnostic of normalized.diagnostics) {
      warning(
        warnings,
        'Auto layout',
        `${diagnostic.field}: ${diagnostic.reason}`,
        shape.id,
      );
    }
    layouts.push(normalized);
  }
  return layouts;
}

function convertPage(
  page: ParsedPenpotPage,
  environment: GeometryProjectionEnvironment,
  warnings: ImportWarning[],
): SourceImportPage {
  const { nodesById, sourceById, roots } = convertBaseNodes(page, warnings);
  const childOrderByParent = new Map(
    page.shapes.map((shape) => [shape.id, [...(shape.shapes ?? [])]]),
  );
  const layouts = normalizeFlexLayouts(
    page,
    nodesById,
    sourceById,
    childOrderByParent,
    warnings,
  );
  let nodes = orderParentsFirst(roots, nodesById, childOrderByParent);
  if (layouts.length > 0) {
    const currentLayouts: NormalizedPenpotAutoLayout[] = layouts.map(
      (layout) => ({
        ...layout,
        container: nodesById.get(layout.container.id)!,
        children: layout.children.map((child) => nodesById.get(child.id)!),
      }),
    );
    const currentNormalized = currentLayouts[currentLayouts.length - 1]!;
    const settled = settlePenpotAutoLayout({
      normalized: currentNormalized,
      normalizedLayouts: currentLayouts,
      pageId: page.id,
      nodes,
      rootIds: roots,
      childIdsByParent: childIdsByParent(nodes),
      environment,
    });
    if (settled.status !== 'settled') {
      const detail = settled.diagnostics
        .map((entry) => `${entry.field}: ${entry.reason}`)
        .join('; ');
      throw new PenpotImportError(
        'invalid-design',
        `Invalid .penpot file: page ${page.id} could not settle (${detail})`,
      );
    }
    for (const diagnostic of settled.diagnostics.slice(
      currentNormalized.diagnostics.length,
    )) {
      const nodeId = /nodes\[([^\]]+)\]/.exec(diagnostic.field)?.[1];
      warning(
        warnings,
        `Auto Layout ${diagnostic.field}`,
        diagnostic.reason,
        nodeId,
      );
    }
    nodes = [...settled.nodes];
  }
  return {
    meta: { name: page.name },
    nodes,
    rootIds: roots,
    imageNodeAssets: new Map(),
  };
}

export function convertPenpotFileToSourceIR(
  parsed: ParsedPenpotFile,
  environment: GeometryProjectionEnvironment,
): SourceImportIR {
  const warnings: ImportWarning[] = [];
  const pages = parsed.files.flatMap((file) =>
    file.pages.map((page) => convertPage(page, environment, warnings)),
  );
  if (pages.length === 0)
    throw new PenpotImportError(
      'invalid-design',
      'Invalid .penpot file: no pages found',
    );
  return { pages, assets: new Map(), warnings };
}

/**
 * Reads a file of Figma's REST API as what `parseFigFile` answers for a `.fig`, so a link and a
 * file share the tree, every conversion rule and every warning. What the API does not say (a
 * star's number of points, for one) comes from the outlines it draws, as it does in a `.fig`
 * file without them.
 */
import { bytesToHex } from '@repo/shared';
import type {
  FigmaBlob,
  FigmaComponentPropDef,
  FigmaComponentPropValue,
  FigmaEffect,
  FigmaGUID,
  FigmaMatrix,
  FigmaNodeChange,
  FigmaPaint,
  ParsedFigFile,
} from '../parseFigFile';
import { FigImportError } from '../FigImportError';
import { apply2x3, invert2x3 } from '../gradientGeometry';
import type { ImportWarning } from '../importWarnings';
import { apiTextFields } from './apiText';
import { encodeVectorCommands } from './encodeVectorCommands';
import type {
  ApiFile,
  ApiNode,
  ApiPaint,
  ApiPath,
  ApiTransform,
} from './figmaApiTypes';
import { gradientTransform } from './gradientTransform';
import { splitPaintedRegions } from './splitPaintedRegions';
import { unreadFields } from './unreadFields';

const IDENTITY: FigmaMatrix = {
  m00: 1,
  m01: 0,
  m02: 0,
  m10: 0,
  m11: 1,
  m12: 0,
};

const matrix = (rows: ApiTransform | undefined): FigmaMatrix | undefined => {
  const [m00, m01, m02] = rows?.[0] ?? [];
  const [m10, m11, m12] = rows?.[1] ?? [];
  return m00 === undefined ||
    m01 === undefined ||
    m02 === undefined ||
    m10 === undefined ||
    m11 === undefined ||
    m12 === undefined
    ? undefined
    : { m00, m01, m02, m10, m11, m12 };
};

/** `a` after `b`. */
const multiply = (a: FigmaMatrix, b: FigmaMatrix): FigmaMatrix => ({
  m00: a.m00 * b.m00 + a.m01 * b.m10,
  m01: a.m00 * b.m01 + a.m01 * b.m11,
  m02: a.m00 * b.m02 + a.m01 * b.m12 + a.m02,
  m10: a.m10 * b.m00 + a.m11 * b.m10,
  m11: a.m10 * b.m01 + a.m11 * b.m11,
  m12: a.m10 * b.m02 + a.m11 * b.m12 + a.m12,
});

/** Layers whose children the API places against the frame around them. */
const GROUPS = new Set(['GROUP', 'TRANSFORM_GROUP', 'BOOLEAN_OPERATION']);

interface Place {
  /** The layer's own matrix on the page. */
  readonly world: FigmaMatrix;
  /** The matrix of the frame around it, itself unless it is a group. */
  readonly frame: FigmaMatrix;
}

const PAGE: Place = { world: IDENTITY, frame: IDENTITY };

/** How far a layer drawn through `world` is from the box the API says it takes on the page. */
function distance(node: ApiNode, world: FigmaMatrix): number {
  const box = node.absoluteBoundingBox;
  const size = node.size;
  if (!box || !size) return 0;
  const corners = [
    apply2x3(world, 0, 0),
    apply2x3(world, size.x, 0),
    apply2x3(world, 0, size.y),
    apply2x3(world, size.x, size.y),
  ];
  return (
    Math.abs(Math.min(...corners.map(({ x }) => x)) - box.x) +
    Math.abs(Math.min(...corners.map(({ y }) => y)) - box.y)
  );
}

/**
 * Where a layer stands. What a group's child is placed against is documented two ways, so it is
 * whichever agrees with the child's box on the page.
 */
function placeOf(node: ApiNode, parent: Place): Place & { local: FigmaMatrix } {
  const own = matrix(node.relativeTransform);
  const box = node.absoluteBoundingBox;
  const toParent = invert2x3(parent.world) ?? IDENTITY;
  let world: FigmaMatrix;
  let againstFrame = false;
  if (own) {
    world = multiply(parent.world, own);
    const inFrame = multiply(parent.frame, own);
    if (
      parent.frame !== parent.world &&
      distance(node, inFrame) < distance(node, world)
    ) {
      world = inFrame;
      againstFrame = true;
    }
  } else world = box ? { ...IDENTITY, m02: box.x, m12: box.y } : parent.world;
  return {
    world,
    frame: GROUPS.has(node.type) ? parent.frame : world,
    // A layer placed against its parent keeps its numbers, untouched by rounding.
    local: own && !againstFrame ? own : multiply(toParent, world),
  };
}

const CONSTRAINTS: Readonly<Record<string, string>> = {
  LEFT: 'MIN',
  TOP: 'MIN',
  RIGHT: 'MAX',
  BOTTOM: 'MAX',
  LEFT_RIGHT: 'STRETCH',
  TOP_BOTTOM: 'STRETCH',
};
const constraint = (value: string | undefined) =>
  value === undefined ? undefined : (CONSTRAINTS[value] ?? value);

const ARROWS: Readonly<Record<string, string>> = {
  LINE_ARROW: 'ARROW_LINES',
  TRIANGLE_ARROW: 'ARROW_EQUILATERAL',
};

const SHARED_FIELDS = [
  'name',
  'visible',
  'locked',
  'opacity',
  'blendMode',
  'strokeWeight',
  'individualStrokeWeights',
  'strokeAlign',
  'strokeCap',
  'cornerRadius',
  'cornerSmoothing',
  'arcData',
  'layoutMode',
  'layoutWrap',
  'itemSpacing',
  'counterAxisSpacing',
  'counterAxisAlignContent',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'primaryAxisAlignItems',
  'counterAxisAlignItems',
  'primaryAxisSizingMode',
  'counterAxisSizingMode',
  'layoutSizingHorizontal',
  'layoutSizingVertical',
  'strokesIncludedInLayout',
  'itemReverseZIndex',
  'layoutPositioning',
  'layoutGrow',
  'layoutAlign',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
] as const satisfies readonly (keyof ApiNode & keyof FigmaNodeChange)[];

const guidOf = (id: string): FigmaGUID | undefined => {
  const [, sessionID, localID] = /^(\d+):(\d+)$/.exec(id) ?? [];
  return sessionID === undefined || localID === undefined
    ? undefined
    : { sessionID: Number(sessionID), localID: Number(localID) };
};

/** Layers inside an instance are named by their way there, which is no number. */
const isInsideInstance = ({ id }: ApiNode) => guidOf(id) === undefined;

/** A component property's identity is at the end of its name: `Label#12:3`. */
const propertyGuid = (name: string) =>
  guidOf(/#(\d+:\d+)$/.exec(name)?.[1] ?? '');

const PROPERTY_TYPES: Readonly<Record<string, FigmaComponentPropDef['type']>> =
  {
    BOOLEAN: 'BOOL',
    TEXT: 'TEXT',
    INSTANCE_SWAP: 'INSTANCE_SWAP',
  };
const PROPERTY_FIELDS = {
  visible: 'VISIBLE',
  characters: 'TEXT_DATA',
  mainComponent: 'OVERRIDDEN_SYMBOL_ID',
} as const;

function propertyValue(type: string, value: unknown): FigmaComponentPropValue {
  if (typeof value === 'boolean') return { boolValue: value };
  if (typeof value !== 'string') return {};
  return type === 'INSTANCE_SWAP'
    ? { guidValue: guidOf(value) }
    : { textValue: { characters: value } };
}

/** Finds the way from the document to a layer, both included. */
export function pathTo(node: ApiNode, id: string): readonly ApiNode[] | null {
  if (node.id === id) return [node];
  for (const child of node.children ?? []) {
    const rest = pathTo(child, id);
    if (rest) return [node, ...rest];
  }
  return null;
}

export interface ReadFigmaFile {
  /** Figma's answer, parsed. */
  readonly file: ApiFile;
  /** Pictures by the reference its paints use. */
  readonly images: ReadonlyMap<string, Uint8Array>;
  /** Only this layer (or page), standing on its page where it stands in Figma. */
  readonly nodeId: string | null;
}

export function figmaFileToParsedFig({
  file,
  images,
  nodeId,
}: ReadFigmaFile): ParsedFigFile {
  const nodeChanges: FigmaNodeChange[] = [];
  const blobs: FigmaBlob[] = [];
  const zipImages = new Map<string, Uint8Array>();
  const warnings: ImportWarning[] = [];
  const readComponents = new Set<string>();
  let unnamed = 0;

  const paints = (list: readonly ApiPaint[]): FigmaPaint[] =>
    list.map((paint) => {
      const { type, visible, opacity, blendMode, color } = paint;
      const shared = { type, visible, opacity, blendMode };
      if (type === 'IMAGE') {
        const hash = new TextEncoder().encode(paint.imageRef ?? '');
        const bytes = images.get(paint.imageRef ?? '');
        if (bytes) zipImages.set(bytesToHex(hash), bytes);
        // The API says "stretch" where the editor says "crop".
        const cropped = paint.scaleMode === 'STRETCH';
        return {
          ...shared,
          image: { hash },
          imageScaleMode: cropped ? 'CROP' : paint.scaleMode,
          ...(cropped
            ? { transform: matrix(paint.imageTransform) ?? IDENTITY }
            : {}),
          rotation: paint.rotation,
          scale: paint.scalingFactor,
        };
      }
      if (!type.startsWith('GRADIENT_')) return { ...shared, color };
      return {
        ...shared,
        stops: paint.gradientStops?.map((stop) => ({ ...stop })),
        transform: gradientTransform(type, paint.gradientHandlePositions),
      };
    });

  const outlines = (paths: readonly ApiPath[] | undefined) =>
    paths?.map(({ path, windingRule }) => {
      blobs.push({ bytes: encodeVectorCommands(path) });
      return { commandsBlob: blobs.length - 1, windingRule };
    });

  function fields(node: ApiNode): Partial<FigmaNodeChange> {
    const shared: Partial<FigmaNodeChange> = {};
    for (const field of SHARED_FIELDS)
      if (node[field] !== undefined)
        (shared as Record<string, unknown>)[field] = node[field];
    const radii = node.rectangleCornerRadii;
    const arrow =
      node.type === 'LINE' &&
      node.strokeCap !== undefined &&
      !['NONE', 'ROUND', 'SQUARE'].includes(node.strokeCap)
        ? (ARROWS[node.strokeCap] ?? node.strokeCap)
        : undefined;
    return {
      ...shared,
      size: node.size
        ? { ...node.size }
        : node.absoluteBoundingBox
          ? {
              x: node.absoluteBoundingBox.width,
              y: node.absoluteBoundingBox.height,
            }
          : undefined,
      ...(node.fills ? { fillPaints: paints(node.fills) } : {}),
      ...(node.strokes ? { strokePaints: paints(node.strokes) } : {}),
      ...(node.strokeDashes ? { dashPattern: [...node.strokeDashes] } : {}),
      ...(arrow ? { startArrowhead: arrow, endArrowhead: arrow } : {}),
      ...(radii?.length === 4
        ? {
            rectangleCornerRadiiIndependent: true,
            rectangleTopLeftCornerRadius: radii[0],
            rectangleTopRightCornerRadius: radii[1],
            rectangleBottomRightCornerRadius: radii[2],
            rectangleBottomLeftCornerRadius: radii[3],
          }
        : {}),
      ...(node.effects
        ? {
            effects: node.effects.map((effect): FigmaEffect => ({
              ...effect,
              offset: effect.offset && { ...effect.offset },
              type:
                effect.type === 'LAYER_BLUR' ? 'FOREGROUND_BLUR' : effect.type,
            })),
          }
        : {}),
      horizontalConstraint: constraint(node.constraints?.horizontal),
      verticalConstraint: constraint(node.constraints?.vertical),
      ...(node.layoutGrids
        ? { layoutGrids: node.layoutGrids.map((grid) => ({ ...grid })) }
        : {}),
      ...(node.exportSettings
        ? {
            exportSettings: node.exportSettings.map(
              ({ suffix, format, constraint: size }) => ({
                suffix,
                imageType: format,
                constraint: size,
              }),
            ),
          }
        : {}),
      ...(node.type === 'GROUP' || node.type === 'TRANSFORM_GROUP'
        ? { frameMaskDisabled: true }
        : node.clipsContent === undefined
          ? {}
          : { frameMaskDisabled: !node.clipsContent }),
      ...(node.isMask ? { mask: true } : {}),
      fillGeometry: outlines(node.fillGeometry),
      strokeGeometry: outlines(node.strokeGeometry),
      ...(node.type === 'TEXT' ? apiTextFields(node, paints) : {}),
      ...components(node),
    };
  }

  function components(node: ApiNode): Partial<FigmaNodeChange> {
    const definitions = Object.entries(node.componentPropertyDefinitions ?? {})
      // Variants are read from the components' names, as in a `.fig` file.
      .filter(([, { type }]) => type !== 'VARIANT')
      .map(
        ([name, { type, defaultValue, preferredValues }]) =>
          ({
            id: propertyGuid(name),
            name,
            // A kind the converter does not know is named in its warning.
            type: PROPERTY_TYPES[type] ?? type,
            initialValue: propertyValue(type, defaultValue),
            preferredValues: preferredValues && {
              stringValues: preferredValues.map(({ key }) => key),
            },
          }) as FigmaComponentPropDef,
      );
    // A layer inside an instance follows the instance's properties, not those of
    // the component around it, and already shows what they say.
    const references = isInsideInstance(node)
      ? []
      : Object.entries(node.componentPropertyReferences ?? {});
    const values = Object.entries(node.componentProperties ?? {}).filter(
      ([, { type }]) => type !== 'VARIANT',
    );
    const main =
      node.componentId === undefined ? undefined : guidOf(node.componentId);
    return {
      ...(main ? { symbolData: { symbolID: main } } : {}),
      ...(file.components?.[node.id]?.key
        ? { componentKey: file.components[node.id]!.key }
        : {}),
      ...(file.componentSets?.[node.id]?.key
        ? { key: file.componentSets[node.id]!.key }
        : {}),
      ...(definitions.length ? { componentPropDefs: definitions } : {}),
      ...(references.length
        ? {
            componentPropRefs: references.flatMap(([field, name]) => {
              const known =
                PROPERTY_FIELDS[field as keyof typeof PROPERTY_FIELDS];
              return known
                ? [{ defID: propertyGuid(name), componentPropNodeField: known }]
                : [];
            }),
          }
        : {}),
      ...(values.length
        ? {
            componentPropAssignments: values.map(([name, { type, value }]) => ({
              defID: propertyGuid(name),
              value: propertyValue(type, value),
            })),
          }
        : {}),
    };
  }

  function readComponentsIn({ type, id, children }: ApiNode): void {
    if (type === 'COMPONENT') readComponents.add(id);
    children?.forEach(readComponentsIn);
  }

  function typeOf({ type, componentId, children }: ApiNode): string {
    if (type === 'TRANSFORM_GROUP') return 'GROUP';
    // Text on a path is kept as the shape of its letters.
    if (type === 'TEXT_PATH') return 'VECTOR';
    // Nothing is in it, and its component is not read: what it shows is its own.
    return type === 'INSTANCE' &&
      !children?.length &&
      !readComponents.has(componentId ?? '')
      ? 'FRAME'
      : type;
  }

  function add(
    given: ApiNode,
    parent: FigmaGUID | null,
    index: number,
    place: Place & { readonly local: FigmaMatrix },
  ): void {
    warnings.push(...unreadFields(given));
    const node = splitPaintedRegions(given);
    const guid = guidOf(node.id) ?? { sessionID: -1, localID: ++unnamed };
    nodeChanges.push({
      ...fields(node),
      guid,
      ...(parent
        ? {
            parentIndex: {
              guid: parent,
              position: String(index).padStart(10, '0'),
            },
          }
        : {}),
      transform: place.local,
      type: typeOf(node),
    });
    // The outline a boolean operation draws is already the result.
    if (node.type === 'BOOLEAN_OPERATION') return;
    const inside =
      node.type === 'DOCUMENT' || node.type === 'CANVAS' ? PAGE : place;
    node.children?.forEach((child, at) =>
      add(child, guid, at, placeOf(child, inside)),
    );
  }

  const { document } = file;
  const pagePlace = { ...PAGE, local: IDENTITY };
  if (nodeId === null || nodeId === document.id) {
    readComponentsIn(document);
    add(document, null, 0, pagePlace);
    return { nodeChanges, blobs, zipImages, warnings };
  }
  const [, page, ...way] = pathTo(document, nodeId) ?? [];
  const target = way.at(-1);
  if (!page)
    throw new FigImportError(
      'missing-document',
      `No layer ${nodeId} in the Figma file`,
    );
  readComponentsIn(target ?? page);
  const root = { sessionID: -1, localID: ++unnamed };
  nodeChanges.push({ guid: root, type: 'DOCUMENT' });
  if (!target) add(page, root, 0, pagePlace);
  else {
    add({ ...page, children: [] }, root, 0, pagePlace);
    let place = pagePlace;
    for (const step of way) place = placeOf(step, place);
    add(target, nodeChanges.at(-1)!.guid!, 0, { ...place, local: place.world });
  }
  return { nodeChanges, blobs, zipImages, warnings };
}

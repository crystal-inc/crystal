import type { BaseNode } from '@repo/engine/nodes';
import {
  parseSvg,
  SvgLayerLimitError,
  type SkippedEntry,
} from '@repo/engine/svg-import';
import { rgbaToHex, rgbaToHex8, type Paint } from '@repo/paint';
import type { CrystalNode } from '../model/types';
import { crystalNodeFromBaseNode } from '../scene/nodeConversion';
import {
  deriveAssetSize,
  type AssetSize,
  type RequestedAssetSize,
} from './assetSize';

export type SvgAssetErrorCode = 'invalid-svg' | 'empty-svg' | 'too-large';

/** An SVG that cannot become editable layers; `message` says why. */
export class SvgAssetError extends Error {
  readonly code: SvgAssetErrorCode;
  constructor(code: SvgAssetErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = 'SvgAssetError';
  }
}

export interface SvgAssetOptions {
  readonly pageId: string;
  /** The parent the root frame lands under; `null` for a page root. */
  readonly parentId: string | null;
  /** The id of the n-th layer in pre-order; 0 is the root frame. */
  idFor(index: number): string;
  /** The root frame's name; the SVG's own when omitted. */
  readonly name?: string;
  /** The box to draw it in; a missing side follows the SVG's aspect ratio (of the drawn content when trimmed). */
  readonly size?: RequestedAssetSize;
  /**
   * Crop to what the SVG draws (`contentBounds`), leaving out the empty margin
   * its viewBox keeps around the artwork. Off by default: an icon set's shared
   * box, padding included, is part of how its icons line up.
   */
  readonly trim?: boolean;
  /** The most layers (the root frame included) it may become. */
  readonly maxLayers?: number;
}

export interface SvgAsset {
  /** Pre-order, the root frame first; each names its parent by the ids `idFor` gave. */
  readonly nodes: readonly CrystalNode[];
  /** What the SVG declares for itself (`width`/`height`, else its viewBox). */
  readonly intrinsicSize: AssetSize;
  readonly viewBox: Readonly<{
    x: number;
    y: number;
    width: number;
    height: number;
  }> | null;
  /** The root frame's size. */
  readonly size: AssetSize;
  /**
   * Where the drawn content sits inside the SVG's own box (`intrinsicSize`
   * units): every layer's box widened by its stroke. `null` when it draws nothing.
   */
  readonly contentBounds: Readonly<{
    x: number;
    y: number;
    width: number;
    height: number;
  }> | null;
  /** Whether the root frame was cropped to `contentBounds`. */
  readonly trimmed: boolean;
  /** Distinct solid and gradient-stop colours its layers paint, `#rrggbb` (or `#rrggbbaa`), in first-use order. */
  readonly colors: readonly string[];
  /** SVG features the layers could not keep (masks, filters, …). */
  readonly skipped: readonly SkippedEntry[];
  /** `<image>` elements, which the layers keep only as a link to their source. */
  readonly embeddedImages: number;
}

type WithChildren = BaseNode & { _children?: BaseNode[] };

const children = (node: BaseNode): BaseNode[] =>
  (node as WithChildren)._children ?? [];

function collectColors(node: BaseNode, into: Set<string>): void {
  const paints = [
    ...(node.components.fills?.fills ?? []),
    ...(node.components.strokes?.strokes ?? []),
  ].filter((item) => item.visible !== false);
  for (const item of paints) {
    const paint: Paint = item.paint;
    const colors =
      paint.type === 'solid'
        ? [paint.color]
        : 'stops' in paint
          ? paint.stops.map((stop) => stop.color)
          : [];
    for (const color of colors)
      into.add(color.a < 1 ? rgbaToHex8(color) : rgbaToHex(color));
  }
}

/**
 * An SVG document as editable layers: the root frame sized to the box asked
 * for (a missing side following the SVG's aspect ratio, its own size when none
 * is given; with `trim`, the box is what the SVG draws rather than its viewBox), holding its groups and paths with their fills and strokes,
 * geometry mapped through the viewBox (any origin). Pure: nothing is written.
 */
export async function svgAssetNodes(
  svg: string,
  options: SvgAssetOptions,
): Promise<SvgAsset> {
  const { maxLayers } = options;
  const parse = (size?: AssetSize, crop?: SvgAsset['contentBounds']) =>
    parseSvg(svg, {
      ...(size ? { size: { ...size } } : {}),
      ...(crop ? { crop: { ...crop } } : {}),
      ...(maxLayers === undefined ? {} : { maxLayers }),
    }).catch((cause: unknown) => {
      if (cause instanceof SvgLayerLimitError)
        throw new SvgAssetError(
          'too-large',
          `the SVG has more than ${maxLayers} layers`,
        );
      throw new SvgAssetError(
        'invalid-svg',
        cause instanceof Error ? cause.message : 'could not parse the SVG',
      );
    });
  const natural = await parse();
  const crop = options.trim ? natural.contentBounds : null;
  const box = crop
    ? { width: crop.width, height: crop.height }
    : natural.intrinsicSize;
  const size = deriveAssetSize(box, options.size);
  const sized =
    !crop &&
    size.width === natural.intrinsicSize.width &&
    size.height === natural.intrinsicSize.height
      ? natural
      : await parse(size, crop);

  const nodes: CrystalNode[] = [];
  const colors = new Set<string>();
  let embeddedImages = 0;
  const visit = (base: BaseNode, parentId: string | null): void => {
    const id = options.idFor(nodes.length);
    const name =
      nodes.length === 0 && options.name !== undefined
        ? options.name
        : base.name;
    nodes.push(
      crystalNodeFromBaseNode({ ...base, id, parentId, name }, options.pageId),
    );
    if (base.type === 'image') embeddedImages += 1;
    collectColors(base, colors);
    for (const child of children(base)) visit(child, id);
  };
  visit(sized.tree, options.parentId);
  if (nodes.length < 2)
    throw new SvgAssetError(
      'empty-svg',
      'the SVG draws nothing the canvas can keep',
    );
  return {
    nodes,
    intrinsicSize: natural.intrinsicSize,
    viewBox: natural.viewBox,
    size,
    contentBounds: natural.contentBounds,
    trimmed: crop !== null,
    colors: [...colors],
    skipped: sized.skipReport.skipped,
    embeddedImages,
  };
}

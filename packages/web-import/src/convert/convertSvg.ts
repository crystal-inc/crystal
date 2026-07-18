import { parseSvg } from '@repo/engine/svg-import';
import type { BaseNode } from '@repo/engine/nodes';

/** Where to place the parsed SVG: the captured on-page rect + node metadata. */
export interface SvgPlacement {
  rect: { x: number; y: number; width: number; height: number };
  name: string;
  opacity: number;
}

export interface AppendSvgVectorNodesOptions {
  readonly layerPath: readonly number[];
  readonly createNodeId: (source: {
    readonly layerPath: readonly number[];
    readonly ordinal: number;
  }) => string;
}

export interface SvgMaterialization {
  readonly rootId: string;
  readonly nativeNodeIds: readonly string[];
}

const SVG_DATA_URL_RE = /^data:image\/svg\+xml[;,]/i;

/** Is this asset data URL an SVG (`data:image/svg+xml;…` / `,…`)? */
export function isSvgDataUrl(dataUrl: string): boolean {
  return SVG_DATA_URL_RE.test(dataUrl);
}

/**
 * Decode an `image/svg+xml` data URL back to its SVG markup. Handles both the
 * base64 form (`;base64,`) and the URL-encoded form (`,<percent-encoded>`), with
 * or without a charset. Returns null if it isn't an SVG data URL or can't decode.
 */
export function decodeSvgDataUrl(dataUrl: string): string | null {
  if (!isSvgDataUrl(dataUrl)) return null;
  const comma = dataUrl.indexOf(',');
  if (comma === -1) return null;
  const meta = dataUrl.slice(0, comma);
  const payload = dataUrl.slice(comma + 1);
  try {
    if (/;base64/i.test(meta)) {
      return typeof atob === 'function'
        ? atob(payload)
        : Buffer.from(payload, 'base64').toString('utf8');
    }
    return decodeURIComponent(payload);
  } catch {
    return null;
  }
}

/**
 * Flatten a parser-emitted tree (root + transient `_children` subtree) into a
 * flat, parents-before-children `BaseNode[]`, wiring each `parentId`. Mirrors
 * what `attachTransientChildren` does against a live SceneGraph, but for the
 * pre-insert flat-array model the web-import converter builds.
 */
function flattenInto(
  node: BaseNode,
  parentId: string | null,
  nodes: BaseNode[],
  options: AppendSvgVectorNodesOptions,
): void {
  node.id = options.createNodeId({
    layerPath: options.layerPath,
    ordinal: nodes.length,
  });
  node.parentId = parentId;
  const children = (node as { _children?: BaseNode[] })._children;
  delete (node as { _children?: BaseNode[] })._children;
  nodes.push(node);
  if (children) {
    for (const child of children) flattenInto(child, node.id, nodes, options);
  }
}

/**
 * Decode SVG markup into engine vector nodes and append the whole subtree (root
 * frame + every descendant) to `nodes`, parented under `parentId` and
 * sized/positioned at the captured `rect`. Returns the subtree root id.
 *
 * The single SVG path for web-import: shared by an inline `<svg>` element
 * (`kind: 'svg'`, markup on the layer) and an SVG used as an image
 * (`<img src="*.svg">` / CSS `background:url(*.svg)`, markup decoded from the
 * asset data URL). Both reuse the engine's existing `parseSvg` — the same
 * importer behind drag-drop + clipboard — so there is exactly ONE SVG decoder in
 * the codebase. The captured rect is handed to `parseSvg` as a size override so
 * viewBox geometry scales to the on-page render size, not the SVG's intrinsic
 * size.
 */
export async function appendSvgVectorNodes(
  svg: string,
  placement: SvgPlacement,
  parentId: string | null,
  nodes: BaseNode[],
  warnings: string[],
  options: AppendSvgVectorNodesOptions,
): Promise<SvgMaterialization> {
  const { rect, name, opacity } = placement;
  const { tree, skipReport } = await parseSvg(svg, {
    size: { width: rect.width, height: rect.height },
  });

  // `parseSvg` builds the root frame at (0,0); move it to the captured on-page
  // position. Width/height already match the rect via the size override above.
  // Keep parseSvg's default name for unnamed SVGs; override only on a real name.
  if (name) tree.name = name;
  tree.components.transform = { ...tree.components.transform, x: rect.x, y: rect.y };
  tree.components.appearance = { ...tree.components.appearance, opacity };

  const vectorNodes: BaseNode[] = [];
  flattenInto(tree, parentId, vectorNodes, options);
  nodes.push(...vectorNodes);

  // Surface anything the SVG importer couldn't represent (embedded text, masks,
  // filters, …) so a fidelity loss inside the SVG isn't silent.
  const label = name ? `SVG "${name}"` : 'SVG';
  for (const entry of skipReport.skipped) {
    warnings.push(`${label}: skipped ${entry.count} ${entry.kind} element(s)`);
  }

  return {
    rootId: tree.id,
    nativeNodeIds: vectorNodes.map((node) => node.id),
  };
}

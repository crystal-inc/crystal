import {
  applyPatch,
  childrenOf,
  diff,
  fromWorkspace,
  restrictToRenderScope,
  visitCrystalImageSources,
  remapCrystalImageSources,
  referencedImageKeys,
  type CrystalDocument,
  type RenderScope,
  type CrystalNode,
} from '@repo/crystal-format';
import {
  createSceneComponentCollector,
  isInComponentDefinitionByLookup,
  type SceneGraph,
} from '@repo/engine/scene';
import { nodeImageSources, type BaseNode } from '@repo/engine/nodes';
import {
  getEffectPadding,
  getNodeStrokeOutset,
  getNodeWorldCorners,
} from '@repo/engine/geometry';
import { measureDevWork, decodeDataUrl } from '@repo/shared';
import { textBodyStats } from '@repo/renderer/render-core/readback/export/textWorkingBytes';
import { createSceneOverrideImageLookup, WorkspaceDoc } from '@repo/workspace';
import type { WriteSlices } from '@repo/workspace/operations';

/**
 * The page a raster draws, as a live scene graph in an ephemeral, unpersisted workspace.
 *
 * Only the selected layout islands and their instance dependencies are materialized.
 * A nested selection retains its owning root's ancestors/siblings for layout and clips.
 * Dependencies from other pages ride along as extra roots and are never exported.
 * `maxNodes` bounds this required scene, rather than unrelated page content.
 */
export interface RasterScene {
  readonly workspace: WorkspaceDoc;
  /** A render-local alias resolves lazily, so layout-only images are never decoded. */
  readonly inlineImages: ReadonlyMap<string, string>;
  readonly graph: SceneGraph;
  readonly pageId: string;
  /** Requested roots present on the page, in paint order (page pre-order). */
  readonly roots: readonly string[];
  /** Pre-order position of every node of the page, for ordering. */
  readonly order: ReadonlyMap<string, number>;
  readonly diagnostics: readonly string[];
  dispose(): Promise<void>;
}

export type RasterSceneOutcome =
  | { readonly ok: true; readonly scene: RasterScene }
  | {
      readonly ok: false;
      readonly reason: 'empty-scope' | 'too-large';
      readonly detail: string;
    };

let sequence = 0;

export interface RasterSceneScope extends RenderScope {
  readonly document: CrystalDocument;
}

/** Empty rootIds selects the page's current roots, in the supplied document. */
export function requestedRasterSceneRoots(
  scope: RasterSceneScope,
  pageId: string,
): readonly string[] {
  return scope.rootIds.length
    ? scope.rootIds
    : childrenOf(scope.document, `page:${pageId}`);
}

/** The requested layout islands and transitive component definitions, shared by live and isolated reads. */
export function prepareRasterSceneScope(
  source: CrystalDocument,
  input: RenderScope,
): RasterSceneScope {
  const document = measureDevWork('agent.raster.scope', () =>
    restrictToRenderScope(source, input),
  );
  return {
    document,
    rootIds: input.rootIds,
    ...(input.pageId === undefined ? {} : { pageId: input.pageId }),
  };
}

export async function buildRasterScene(
  source: CrystalDocument,
  input: RenderScope & { readonly maxNodes: number },
): Promise<RasterSceneOutcome> {
  return materializeRasterScene(
    prepareRasterSceneScope(source, input),
    input.maxNodes,
  );
}

export async function materializeRasterScene(
  input: RasterSceneScope,
  maxNodes: number,
  slices?: WriteSlices,
): Promise<RasterSceneOutcome> {
  const { document } = input;
  const pageId =
    input.pageId ??
    input.rootIds
      .map((id) => document.nodes.get(id)?.pageId)
      .find((id) => id !== undefined) ??
    document.pages[0]?.id;
  const page = document.pages.find((entry) => entry.id === pageId);
  if (!page || pageId === undefined)
    return { ok: false, reason: 'empty-scope', detail: 'no such page' };

  const nodes = new Map<string, CrystalNode>();
  const childOrder = new Map<string, string[]>();
  const pageRoots: string[] = [...childrenOf(document, `page:${pageId}`)];
  const order = new Map<string, number>();
  let tooLarge = false;
  const include = (rootId: string, asRoot: boolean): void => {
    const stack = [rootId];
    while (stack.length) {
      const id = stack.pop()!;
      const node = document.nodes.get(id);
      if (!node || nodes.has(id)) continue;
      if (nodes.size >= maxNodes) {
        tooLarge = true;
        return;
      }
      nodes.set(
        id,
        asRoot && id === rootId
          ? { ...node, pageId, parentId: null }
          : { ...node, pageId },
      );
      order.set(id, order.size);
      const children = childrenOf(document, `node:${id}`);
      if (children.length) childOrder.set(`node:${id}`, [...children]);
      for (let index = children.length - 1; index >= 0; index -= 1)
        stack.push(children[index]!);
    }
  };
  for (const id of pageRoots) include(id, false);
  // The shared scope already contains the transitive dependency closure.
  for (const dependencyPage of document.pages) {
    if (dependencyPage.id === pageId) continue;
    for (const id of childrenOf(document, `page:${dependencyPage.id}`)) {
      include(id, true);
      pageRoots.push(id);
    }
  }
  if (tooLarge) {
    return {
      ok: false,
      reason: 'too-large',
      detail: `page has more than ${maxNodes} nodes`,
    };
  }
  for (const [key, children] of childOrder)
    childOrder.set(
      key,
      children.filter((id) => nodes.has(id)),
    );
  childOrder.set(
    `page:${pageId}`,
    pageRoots.filter((id) => nodes.has(id)),
  );

  const roots = [...new Set(requestedRasterSceneRoots(input, pageId))]
    .filter((id) => order.has(id))
    .sort((left, right) => order.get(left)! - order.get(right)!);
  if (roots.length === 0)
    return {
      ok: false,
      reason: 'empty-scope',
      detail: 'no requested node is on the page',
    };

  const inlineImages = aliasInlineImages(nodes, document);
  const scoped: CrystalDocument = {
    version: 1,
    baseFontSize: document.baseFontSize,
    tokenSets: document.tokenSets,
    themeGroups: document.themeGroups,
    programs: document.programs,
    pages: [page],
    nodes,
    childOrder,
  };
  sequence += 1;
  const workspace = await WorkspaceDoc.createEphemeral({
    workspaceId: `design-raster-${sequence}`,
    workspaceName: 'Design raster',
  });
  try {
    const diagnostics = new Set<string>();
    const patch = measureDevWork('agent.raster.diff', () =>
      diff(fromWorkspace(workspace), scoped),
    );
    // This span ends at the first yield. The caller separately records total build time.
    const applied = await measureDevWork(
      'agent.raster.apply-before-yield',
      () =>
        applyPatch(workspace, patch, {
          label: 'Design raster',
          authority: { kind: 'user' },
          ...(slices ? { slices } : {}),
        }),
      () => ({ operations: patch.length }),
    );
    for (const rejection of applied.rejected)
      diagnostics.add(`apply-rejected:${rejection.reason}`);
    const graph = workspace.getPage(pageId)?.sceneGraph;
    if (!graph) {
      await workspace.destroy();
      return {
        ok: false,
        reason: 'empty-scope',
        detail: 'page did not materialize',
      };
    }
    const present = roots.filter((id) => graph.getNode(id));
    if (present.length === 0) {
      await workspace.destroy();
      return {
        ok: false,
        reason: 'empty-scope',
        detail: 'no requested node materialized',
      };
    }
    return {
      ok: true,
      scene: {
        workspace,
        inlineImages,
        graph,
        pageId,
        roots: present,
        order,
        diagnostics: [...diagnostics].sort(),
        dispose: () => workspace.destroy(),
      },
    };
  } catch (error) {
    await workspace.destroy();
    throw error;
  }
}

// A data URL can exceed the scene's key length. Keep its body out of the
// graph and diagnostics, without changing the editable document or its assets.
function aliasInlineImages(
  nodes: Map<string, CrystalNode>,
  document: CrystalDocument,
) {
  const sources = new Map<string, string>();
  const aliases = new Map<string, string>();
  let reserved: ReadonlySet<string> | undefined;
  let next = 0;
  for (const [id, node] of nodes) {
    let inline = false;
    visitCrystalImageSources(node, (source) => {
      if (!source.startsWith('data:')) return;
      inline = true;
      if (aliases.has(source)) return;
      reserved ??= referencedImageKeys(document);
      let key: string;
      do {
        key = `inline-raster-${++next}`;
      } while (reserved.has(key));
      sources.set(key, source);
      aliases.set(source, key);
    });
    if (inline) nodes.set(id, remapCrystalImageSources(node, aliases));
  }
  return sources;
}

export function readSceneImage(
  inline: ReadonlyMap<string, string> | undefined,
  key: string,
  read?: (
    key: string,
  ) => Uint8Array | undefined | Promise<Uint8Array | undefined>,
) {
  const source = inline?.get(key);
  if (!source) return read?.(key);
  const decoded = decodeDataUrl(source);
  return decoded.ok ? decoded.bytes : undefined;
}

/** Layout needs siblings too. Only the selection and its transitive component sources paint. */
export function paintedSceneNodes(
  graph: SceneGraph,
  roots: readonly string[],
): BaseNode[] {
  // A slice crops the scene behind it, including siblings outside its subtree.
  if (roots.some((id) => graph.getNode(id)?.type === 'slice'))
    return [...graph.getAllNodes().values()];
  const nodes: BaseNode[] = [];
  const seen = new Set<string>();
  const queue = [...roots];
  // The raster graph contains one page, with cross-page definitions already materialized.
  const pageId = graph.getComponentSources()?.pageId ?? '';
  const collect = createSceneComponentCollector({
    readNode: (_, id) => graph.getNode(id),
    resolveSet: (address) =>
      graph.getNode(address.nodeId)?.components.componentSet
        ? address
        : undefined,
    visit: (_, id) => {
      if (!seen.has(id)) queue.push(id);
    },
  });
  while (queue.length) {
    const id = queue.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = graph.getNode(id);
    if (!node) continue;
    nodes.push(node);
    if (node.components.instance || node.components.componentPropertyDefs)
      collect(node, pageId);
    for (const child of graph.getChildIds(id)) queue.push(child);
  }
  return nodes;
}

/** Images the rasterizer needs, including rich text and active instance overrides. */
export function sceneImageKeys(
  graph: SceneGraph,
  nodes: Iterable<BaseNode> = graph.getAllNodes().values(),
): readonly string[] {
  const keys = new Set<string>();
  const overrideImages = createSceneOverrideImageLookup(graph);
  for (const node of nodes) {
    for (const source of nodeImageSources(node, { overrides: false }))
      keys.add(source);
    for (const [key, use] of overrideImages(node))
      if (use !== 'dormant') keys.add(key);
  }
  return [...keys].sort();
}

/**
 * The world-space extent an image is drawn over, per axis of the WHOLE source image: the largest
 * box any use maps the image onto, divided by the share of the source that use samples (a crop
 * samples a sub-rect; every other fit maps the whole image). A render at `scale` device pixels per
 * world unit needs at most `max(width / imageWidth, height / imageHeight) × scale` source pixels per
 * image pixel, so a source larger than that can be registered downsampled without losing anything
 * the render shows.
 *
 * `null` means "keep every source pixel": a tile repeats the image at its native period, which a
 * resized texture cannot carry, and an image inside a component is also drawn by its instances at
 * whatever box they resolve to. Every other key the scene references gets an extent.
 */
export interface SceneImageExtent {
  readonly width: number;
  readonly height: number;
}

export function sceneImageExtents(
  graph: SceneGraph,
  nodes: Iterable<BaseNode> = graph.getAllNodes().values(),
): ReadonlyMap<string, SceneImageExtent | null> {
  const extents = new Map<string, SceneImageExtent | null>();
  const insideComponent = new Map<string, boolean>();
  const readNode = (id: string) => graph.getNode(id);
  const readParentId = (id: string) => graph.getParent(id)?.id;
  const use = (key: string, extent: SceneImageExtent | null): void => {
    if (!extents.has(key)) {
      extents.set(key, extent);
      return;
    }
    const current = extents.get(key)!;
    if (current === null || extent === null) {
      extents.set(key, null);
      return;
    }
    extents.set(key, {
      width: Math.max(current.width, extent.width),
      height: Math.max(current.height, extent.height),
    });
  };
  for (const node of nodes) {
    const components = node.components;
    const keys: {
      key: string;
      fit: string;
      crop: readonly number[] | undefined;
    }[] = [];
    if (components.image && typeof components.image.src === 'string') {
      keys.push({
        key: components.image.src,
        fit: components.image.fit,
        crop: components.image.cropTransform,
      });
    }
    for (const item of [
      ...(components.fills?.fills ?? []),
      ...(components.strokes?.strokes ?? []),
    ]) {
      const paint = item.paint as {
        type?: unknown;
        imageHash?: unknown;
        scaleMode?: unknown;
        cropTransform?: readonly number[];
      };
      if (paint?.type === 'image' && typeof paint.imageHash === 'string') {
        keys.push({
          key: paint.imageHash,
          fit: String(paint.scaleMode),
          crop: paint.cropTransform,
        });
      }
    }
    if (keys.length === 0) continue;
    const box = isInComponentDefinitionByLookup(
      node.id,
      readNode,
      readParentId,
      insideComponent,
    )
      ? null
      : worldBoxEdges(graph, node.id);
    for (const { key, fit, crop } of keys) {
      if (box === null || fit === 'tile') {
        use(key, null);
        continue;
      }
      const share = fit === 'crop' ? cropShare(crop) : { width: 1, height: 1 };
      use(
        key,
        share === null
          ? null
          : {
              width: box.width / share.width,
              height: box.height / share.height,
            },
      );
    }
  }
  return extents;
}

/** The lengths of a node's two box edges in world units, through its complete world affine. */
function worldBoxEdges(graph: SceneGraph, id: string): SceneImageExtent | null {
  const corners = getNodeWorldCorners(graph, id);
  if (!corners) return null;
  const [origin, right, , down] = corners;
  const width = Math.hypot(right.x - origin.x, right.y - origin.y);
  const height = Math.hypot(down.x - origin.x, down.y - origin.y);
  return Number.isFinite(width) && Number.isFinite(height)
    ? { width, height }
    : null;
}

/**
 * The share of the source a crop samples on each axis: the axis-aligned bounds of the box's unit
 * square under the crop affine, clamped to the image, exactly what render-core samples. `null`
 * when the transform is unusable (render-core then samples the whole image; keeping every pixel is
 * the safe answer either way).
 */
function cropShare(
  crop: readonly number[] | undefined,
): SceneImageExtent | null {
  if (crop === undefined) return { width: 1, height: 1 };
  if (crop.length !== 6 || !crop.every(Number.isFinite)) return null;
  const [a, b, tx, c, d, ty] = crop as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const xs = [tx, a + tx, b + tx, a + b + tx];
  const ys = [ty, c + ty, d + ty, c + d + ty];
  const clamp = (value: number) => Math.min(Math.max(value, 0), 1);
  const width = clamp(Math.max(...xs)) - clamp(Math.min(...xs));
  const height = clamp(Math.max(...ys)) - clamp(Math.min(...ys));
  return width > 0 && height > 0 ? { width, height } : null;
}

/** Keep the caller's order, including explicitly selected descendants. */
export function partitionRasterRoots(
  graph: SceneGraph,
  roots: readonly string[],
) {
  const paintedRoots: string[] = [];
  const unpaintedRoots: string[] = [];
  for (const id of roots) {
    if (rootPaintsNothing(graph, id)) unpaintedRoots.push(id);
    else paintedRoots.push(id);
  }
  return { paintedRoots, unpaintedRoots };
}

/**
 * True when nothing in `rootId`'s subtree can put a pixel down: every node is invisible, or has
 * no area AND no stroke reaching outside its box AND no effect reach AND no text. Such a root has
 * no export geometry in render-core: answered here from the model, so any OTHER missing geometry
 * stays a failure instead of being mistaken for "nothing to draw".
 */
export function rootPaintsNothing(graph: SceneGraph, rootId: string): boolean {
  for (const id of subtreeIds(graph, rootId)) {
    const node = graph.getNode(id);
    if (!node || node.components.appearance?.visible === false) continue;
    const box = node.components.transform;
    if (box && box.width > 0 && box.height > 0) return false;
    if (getNodeStrokeOutset(node) > 0 || getEffectPadding(node) > 0)
      return false;
    if (node.components.text && textBodyStats(graph, id).characters > 0)
      return false;
  }
  return true;
}

/** A root and every node below it, in pre-order. */
export function subtreeIds(
  graph: SceneGraph,
  rootId: string,
): readonly string[] {
  const out: string[] = [];
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop()!;
    if (!graph.getNode(id)) continue;
    out.push(id);
    const children = graph.getChildIds(id);
    for (let index = children.length - 1; index >= 0; index -= 1)
      stack.push(children[index]!);
  }
  return out;
}

import {
  applyPatch,
  childrenOf,
  diff,
  fromWorkspace,
  restrictToRenderScope,
  type CrystalDocument,
  type RenderScope,
  type CrystalNode,
} from '@repo/crystal-format'
import { isInComponentDefinitionByLookup, type SceneGraph } from '@repo/engine/scene'
import type { BaseNode } from '@repo/engine/nodes'
import { getEffectPadding, getNodeStrokeOutset, getNodeWorldCorners } from '@repo/engine/geometry'
import { measureDevWork } from '@repo/shared'
import { WorkspaceDoc } from '@repo/workspace'

/**
 * The page a raster draws, as a live scene graph in an ephemeral, unpersisted workspace.
 *
 * Only the selected layout islands and their instance dependencies are materialized.
 * A nested selection retains its owning root's ancestors/siblings for layout and clips.
 * Dependencies from other pages ride along as extra roots and are never exported.
 * `maxNodes` bounds this required scene, rather than unrelated page content.
 */
export interface RasterScene {
  readonly workspace: WorkspaceDoc
  readonly graph: SceneGraph
  readonly pageId: string
  /** Requested roots present on the page, in paint order (page pre-order). */
  readonly roots: readonly string[]
  /** Pre-order position of every node of the page, for ordering. */
  readonly order: ReadonlyMap<string, number>
  readonly diagnostics: readonly string[]
  dispose(): Promise<void>
}

export type RasterSceneOutcome =
  | { readonly ok: true; readonly scene: RasterScene }
  | { readonly ok: false; readonly reason: 'empty-scope' | 'too-large'; readonly detail: string }

let sequence = 0

export interface RasterSceneScope extends RenderScope {
  readonly document: CrystalDocument
}

/** Empty rootIds selects the page's current roots, in the supplied document. */
export function requestedRasterSceneRoots(scope: RasterSceneScope, pageId: string): readonly string[] {
  return scope.rootIds.length ? scope.rootIds : childrenOf(scope.document, `page:${pageId}`)
}

/** The requested layout islands and transitive component definitions, shared by live and isolated reads. */
export function prepareRasterSceneScope(source: CrystalDocument, input: RenderScope): RasterSceneScope {
  const document = measureDevWork('agent.raster.scope', () => restrictToRenderScope(source, input))
  return { document, rootIds: input.rootIds, ...(input.pageId === undefined ? {} : { pageId: input.pageId }) }
}

export async function buildRasterScene(
  source: CrystalDocument,
  input: RenderScope & { readonly maxNodes: number },
): Promise<RasterSceneOutcome> {
  return materializeRasterScene(prepareRasterSceneScope(source, input), input.maxNodes)
}

export async function materializeRasterScene(input: RasterSceneScope, maxNodes: number): Promise<RasterSceneOutcome> {
  const { document } = input
  const pageId = input.pageId
    ?? input.rootIds.map((id) => document.nodes.get(id)?.pageId).find((id) => id !== undefined)
    ?? document.pages[0]?.id
  const page = document.pages.find((entry) => entry.id === pageId)
  if (!page || pageId === undefined) return { ok: false, reason: 'empty-scope', detail: 'no such page' }

  const nodes = new Map<string, CrystalNode>()
  const childOrder = new Map<string, string[]>()
  const pageRoots: string[] = [...childrenOf(document, `page:${pageId}`)]
  const order = new Map<string, number>()
  let tooLarge = false
  const include = (rootId: string, asRoot: boolean): void => {
    const stack = [rootId]
    while (stack.length) {
      const id = stack.pop()!
      const node = document.nodes.get(id)
      if (!node || nodes.has(id)) continue
      if (nodes.size >= maxNodes) {
        tooLarge = true
        return
      }
      nodes.set(id, asRoot && id === rootId ? { ...node, pageId, parentId: null } : { ...node, pageId })
      order.set(id, order.size)
      const children = childrenOf(document, `node:${id}`)
      if (children.length) childOrder.set(`node:${id}`, [...children])
      for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]!)
    }
  }
  for (const id of pageRoots) include(id, false)
  // The shared scope already contains the transitive dependency closure.
  for (const dependencyPage of document.pages) {
    if (dependencyPage.id === pageId) continue
    for (const id of childrenOf(document, `page:${dependencyPage.id}`)) {
      include(id, true)
      pageRoots.push(id)
    }
  }
  if (tooLarge) {
    return { ok: false, reason: 'too-large', detail: `page has more than ${maxNodes} nodes` }
  }
  for (const [key, children] of childOrder) childOrder.set(key, children.filter((id) => nodes.has(id)))
  childOrder.set(`page:${pageId}`, pageRoots.filter((id) => nodes.has(id)))

  const roots = [...new Set(requestedRasterSceneRoots(input, pageId))]
    .filter((id) => order.has(id))
    .sort((left, right) => order.get(left)! - order.get(right)!)
  if (roots.length === 0) return { ok: false, reason: 'empty-scope', detail: 'no requested node is on the page' }

  const scoped: CrystalDocument = {
    version: 1,
    baseFontSize: document.baseFontSize,
    tokenSets: document.tokenSets,
    themeGroups: document.themeGroups,
    programs: document.programs,
    pages: [page],
    nodes,
    childOrder,
  }
  sequence += 1
  const workspace = await WorkspaceDoc.createEphemeral({
    workspaceId: `design-raster-${sequence}`,
    workspaceName: 'Design raster',
  })
  try {
    const diagnostics = new Set<string>()
    const patch = measureDevWork('agent.raster.diff', () => diff(fromWorkspace(workspace), scoped))
    // This span ends at the first yield. The caller separately records total build time.
    const applied = await measureDevWork('agent.raster.apply-before-yield', () => applyPatch(workspace, patch, {
      label: 'Design raster',
      authority: { kind: 'user' },
    }), () => ({ operations: patch.length }))
    for (const rejection of applied.rejected) diagnostics.add(`apply-rejected:${rejection.reason}`)
    const graph = workspace.getPage(pageId)?.sceneGraph
    if (!graph) {
      await workspace.destroy()
      return { ok: false, reason: 'empty-scope', detail: 'page did not materialize' }
    }
    const present = roots.filter((id) => graph.getNode(id))
    if (present.length === 0) {
      await workspace.destroy()
      return { ok: false, reason: 'empty-scope', detail: 'no requested node materialized' }
    }
    return {
      ok: true,
      scene: {
        workspace,
        graph,
        pageId,
        roots: present,
        order,
        diagnostics: [...diagnostics].sort(),
        dispose: () => workspace.destroy(),
      },
    }
  } catch (error) {
    await workspace.destroy()
    throw error
  }
}

/** Image keys the scene references: image nodes' `src` and every image paint's `imageHash`. */
export function sceneImageKeys(graph: SceneGraph): readonly string[] {
  const keys = new Set<string>()
  const paints = (items: readonly { paint?: unknown }[] | undefined): void => {
    for (const item of items ?? []) {
      const paint = item.paint as { type?: unknown; imageHash?: unknown } | undefined
      if (paint?.type === 'image' && typeof paint.imageHash === 'string') keys.add(paint.imageHash)
    }
  }
  for (const node of graph.getAllNodes().values() as Iterable<BaseNode>) {
    const components = node.components
    if (components.image && typeof components.image.src === 'string') keys.add(components.image.src)
    paints(components.fills?.fills)
    paints(components.strokes?.strokes)
  }
  return [...keys].sort()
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
  readonly width: number
  readonly height: number
}

export function sceneImageExtents(graph: SceneGraph): ReadonlyMap<string, SceneImageExtent | null> {
  const extents = new Map<string, SceneImageExtent | null>()
  const insideComponent = new Map<string, boolean>()
  const readNode = (id: string) => graph.getNode(id)
  const readParentId = (id: string) => graph.getParent(id)?.id
  const use = (key: string, extent: SceneImageExtent | null): void => {
    if (!extents.has(key)) {
      extents.set(key, extent)
      return
    }
    const current = extents.get(key)!
    if (current === null || extent === null) {
      extents.set(key, null)
      return
    }
    extents.set(key, { width: Math.max(current.width, extent.width), height: Math.max(current.height, extent.height) })
  }
  for (const node of graph.getAllNodes().values() as Iterable<BaseNode>) {
    const components = node.components
    const keys: { key: string; fit: string; crop: readonly number[] | undefined }[] = []
    if (components.image && typeof components.image.src === 'string') {
      keys.push({ key: components.image.src, fit: components.image.fit, crop: components.image.cropTransform })
    }
    for (const item of [...(components.fills?.fills ?? []), ...(components.strokes?.strokes ?? [])]) {
      const paint = item.paint as { type?: unknown; imageHash?: unknown; scaleMode?: unknown; cropTransform?: readonly number[] }
      if (paint?.type === 'image' && typeof paint.imageHash === 'string') {
        keys.push({ key: paint.imageHash, fit: String(paint.scaleMode), crop: paint.cropTransform })
      }
    }
    if (keys.length === 0) continue
    const box = isInComponentDefinitionByLookup(node.id, readNode, readParentId, insideComponent)
      ? null
      : worldBoxEdges(graph, node.id)
    for (const { key, fit, crop } of keys) {
      if (box === null || fit === 'tile') {
        use(key, null)
        continue
      }
      const share = fit === 'crop' ? cropShare(crop) : { width: 1, height: 1 }
      use(key, share === null ? null : { width: box.width / share.width, height: box.height / share.height })
    }
  }
  return extents
}

/** The lengths of a node's two box edges in world units, through its complete world affine. */
function worldBoxEdges(graph: SceneGraph, id: string): SceneImageExtent | null {
  const corners = getNodeWorldCorners(graph, id)
  if (!corners) return null
  const [origin, right, , down] = corners
  const width = Math.hypot(right.x - origin.x, right.y - origin.y)
  const height = Math.hypot(down.x - origin.x, down.y - origin.y)
  return Number.isFinite(width) && Number.isFinite(height) ? { width, height } : null
}

/**
 * The share of the source a crop samples on each axis: the axis-aligned bounds of the box's unit
 * square under the crop affine, clamped to the image — exactly what render-core samples. `null`
 * when the transform is unusable (render-core then samples the whole image; keeping every pixel is
 * the safe answer either way).
 */
function cropShare(crop: readonly number[] | undefined): SceneImageExtent | null {
  if (crop === undefined) return { width: 1, height: 1 }
  if (crop.length !== 6 || !crop.every(Number.isFinite)) return null
  const [a, b, tx, c, d, ty] = crop as [number, number, number, number, number, number]
  const xs = [tx, a + tx, b + tx, a + b + tx]
  const ys = [ty, c + ty, d + ty, c + d + ty]
  const clamp = (value: number) => Math.min(Math.max(value, 0), 1)
  const width = clamp(Math.max(...xs)) - clamp(Math.min(...xs))
  const height = clamp(Math.max(...ys)) - clamp(Math.min(...ys))
  return width > 0 && height > 0 ? { width, height } : null
}

/**
 * True when nothing in `rootId`'s subtree can put a pixel down: every node is invisible, or has
 * no area AND no stroke reaching outside its box AND no effect reach AND no text. Such a root has
 * no export geometry in render-core — answered here from the model, so any OTHER missing geometry
 * stays a failure instead of being mistaken for "nothing to draw".
 */
export function rootPaintsNothing(graph: SceneGraph, rootId: string): boolean {
  for (const id of subtreeIds(graph, rootId)) {
    const node = graph.getNode(id)
    if (!node || node.components.appearance?.visible === false) continue
    const box = node.components.transform
    if (box && box.width > 0 && box.height > 0) return false
    if (getNodeStrokeOutset(node) > 0 || getEffectPadding(node) > 0) return false
    if (node.components.text && textBodyStats(graph, id).characters > 0) return false
  }
  return true
}

/**
 * Text-layout working memory render-core's raster export admits for this scene's text, by
 * render-core's own admission rule (`render/text/layout.rs`: a 64 KiB allowance per constructed
 * paragraph plus 256 bytes per input byte, every pass admitted up front — two passes covers a
 * truncation re-fit or a text stroke). The export's default (32 MiB) holds ~500 paragraphs; a
 * caller drawing a whole page sizes the budget with this instead.
 */
export function sceneTextLayoutBytes(graph: SceneGraph): number {
  const PARAGRAPH_BYTES = 64 * 1024
  const INPUT_BYTES_PER_BYTE = 256
  const PASSES = 2
  let bytes = 0
  for (const node of graph.getAllNodes().values() as Iterable<BaseNode>) {
    if (!node.components.text) continue
    const stats = textBodyStats(graph, node.id)
    bytes += PASSES * (Math.max(stats.blocks, 1) * PARAGRAPH_BYTES + stats.characters * 4 * INPUT_BYTES_PER_BYTE)
  }
  return bytes
}

/** Block count and character count of a text node's body. */
function textBodyStats(graph: SceneGraph, id: string): { blocks: number; characters: number } {
  let blocks = 0
  let characters = 0
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    const { type, text, content } = node as { type?: unknown; text?: unknown; content?: unknown }
    if (type === 'paragraph' || type === 'list_item') blocks += 1
    if (typeof text === 'string') characters += text.length
    if (Array.isArray(content)) for (const child of content) visit(child)
  }
  visit(graph.readTextBody(id))
  return { blocks, characters }
}

/** A root and every node below it, in pre-order. */
export function subtreeIds(graph: SceneGraph, rootId: string): readonly string[] {
  const out: string[] = []
  const stack = [rootId]
  while (stack.length) {
    const id = stack.pop()!
    if (!graph.getNode(id)) continue
    out.push(id)
    const children = graph.getChildIds(id)
    for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]!)
  }
  return out
}

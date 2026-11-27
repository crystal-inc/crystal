import type { WebImportLayerNode } from '@repo/api-contracts';
import type { ImportWarning } from '@repo/engine/import';
import {
  createInstanceNode,
  createNode,
  hasComponent,
  normalizeTransformForWrite,
  type BaseNode,
} from '@repo/engine/nodes';
import { autoFitInset, componentLayerId } from '@repo/engine/scene';
import type { Fill } from '@repo/paint';

/** The gap kept between scene component sets stacked beside the page. */
const SET_GAP = 160;
/** The gap between neighbouring variants in a scene component set. */
const VARIANT_GAP = 80;

/** A scroll scene's instance and the set holding its screens. */
interface ScrollSceneSet {
  readonly instance: BaseNode;
  readonly family: BaseNode;
  readonly variants: readonly BaseNode[];
}

/** What `placeScrollSceneSets` places once the page's layout is settled. */
export interface LoweredScrollScenes {
  readonly page: BaseNode;
  readonly scenes: readonly ScrollSceneSet[];
}

/**
 * Lay `variants` out in a row inside `family` and give the set the box its
 * auto-fit would settle on, so the first geometry pass finds nothing to
 * refit. Every box is written as the engine would store it.
 */
function fitSet(
  family: BaseNode,
  variants: readonly BaseNode[],
  x: number,
): void {
  const inset = autoFitInset(family, variants);
  let right = inset;
  let height = 0;
  for (const variant of variants) {
    const transform = normalizeTransformForWrite(variant.type, {
      ...variant.components.transform,
      x: right,
      y: inset,
    });
    variant.components.transform = transform;
    right += transform.width + VARIANT_GAP;
    height = Math.max(height, transform.height);
  }
  family.components.transform = normalizeTransformForWrite(family.type, {
    ...family.components.transform,
    x,
    width: right - VARIANT_GAP + inset,
    height: height + inset * 2,
  });
}

/**
 * Turn each scroll-pinned scene into an instance showing its first screen,
 * with every screen it had as an editable variant in a set beside the page,
 * level with the scene. The scroll distance the scene stayed pinned for is
 * taken out of the page, so the canvas shows no empty band below it.
 */
export function lowerCapturedScrollScenes(
  nodes: BaseNode[],
  sourceById: Map<string, WebImportLayerNode>,
  rootIds: readonly string[],
  frameIds: Set<string>,
  warnings: ImportWarning[],
): LoweredScrollScenes | null {
  const page = nodes.find((node) => rootIds.includes(node.id));
  if (!page) return null;
  const scenes: (ScrollSceneSet & { travel: number })[] = [];
  for (const owner of [...nodes].reverse()) {
    const data = sourceById.get(owner.id)?.interaction?.scrollScene;
    if (!data) continue;
    const directChildren = nodes.filter((node) => node.parentId === owner.id);
    const variants = data.states.map((state) =>
      directChildren.find(
        (child) =>
          sourceById.get(child.id)?.interaction?.sourceKey === state.sourceKey,
      ),
    );
    if (variants.some((variant) => !variant || variant.type !== 'frame')) {
      warnings.push({
        nodeId: owner.id,
        feature: 'Interaction',
        reason: `Local scene alternative was not captured for "${owner.name}"`,
      });
      continue;
    }
    const completeVariants = variants.filter(
      (variant): variant is BaseNode => variant !== undefined,
    );
    const defaultVariantId = completeVariants[data.initialIndex]!.id;
    const backdrop = sceneBackdrop(nodes, owner);
    for (const variant of completeVariants) {
      variant.components.componentVariant = { coordinates: {} };
      if (backdrop && !paintsFill(variant))
        variant.components.fills = { fills: structuredClone(backdrop) };
    }
    const family = createNode('frame', {
      componentSet: { defaultVariantId, variantAxes: [] },
      fills: { fills: [] },
    });
    family.name = `${owner.name} scenes`;
    const byParent = new Map<string, BaseNode[]>();
    for (const node of nodes) {
      if (!node.parentId) continue;
      const siblings = byParent.get(node.parentId) ?? [];
      siblings.push(node);
      byParent.set(node.parentId, siblings);
    }
    const definitionNodes: BaseNode[] = [family];
    const definitionIds = new Set<string>();
    for (const variant of completeVariants) {
      variant.parentId = family.id;
      const identities = new Set<string>();
      const visit = (node: BaseNode, path: string) => {
        definitionNodes.push(node);
        definitionIds.add(node.id);
        if (node !== variant) {
          const origin = sourceById.get(node.id)?.interaction?.originSourceKey;
          let identity =
            origin === undefined
              ? `path:${path}:${node.type}`
              : `source:${origin}`;
          if (identities.has(identity)) identity += `:path:${path}`;
          identities.add(identity);
          node.components.componentLayer = { id: componentLayerId(identity) };
        }
        (byParent.get(node.id) ?? []).forEach((child, index) =>
          visit(child, `${path}.${index}`),
        );
      };
      visit(variant, 'root');
    }
    const instance = createInstanceNode({
      transform: owner.components.transform,
      componentSetId: family.id,
      variantId: defaultVariantId,
    });
    instance.components.appearance = owner.components.appearance;
    if (owner.components.layoutChild)
      instance.components.layoutChild = owner.components.layoutChild;
    owner.components = instance.components;
    frameIds.delete(owner.id);
    // Definitions are additional same-page roots. Only the website remains a placement root.
    const retained = nodes.filter((node) => !definitionIds.has(node.id));
    nodes.splice(0, nodes.length, ...retained, ...definitionNodes);
    scenes.push({
      instance: owner,
      family,
      variants: completeVariants,
      travel: data.activeEnd - data.start,
    });
  }
  for (const scene of scenes) {
    if (scene.travel <= 0) continue;
    const kept = removeScrollTravel(
      nodes,
      sourceById,
      page,
      scene.instance,
      scene.travel,
    );
    if (kept)
      warnings.push({
        nodeId: scene.instance.id,
        feature: 'Interaction',
        reason: `Scroll distance kept below "${scene.instance.name}": ${kept}`,
      });
  }
  return { page, scenes };
}

/**
 * Stand each scene's set beside the page, fitted to its variants. Runs once
 * the variants' own layout is settled: their sizes are what a set fits.
 */
export function placeScrollSceneSets(
  nodes: readonly BaseNode[],
  lowered: LoweredScrollScenes | null,
): void {
  if (!lowered) return;
  const { page, scenes } = lowered;
  const x =
    page.components.transform.x + page.components.transform.width + SET_GAP;
  for (const scene of scenes) fitSet(scene.family, scene.variants, x);
  placeSets(nodes, page, scenes);
}

function paintsFill(node: BaseNode): boolean {
  return (node.components.fills?.fills ?? []).some(
    (fill) => fill.visible && fill.opacity > 0,
  );
}

/**
 * The paint a scene shows through on the page: its owner's own, else the
 * nearest ancestor's when it is solid (a gradient or image there is laid out
 * for a larger box). A variant painting nothing carries it, so the set shows
 * each screen as the page does.
 */
function sceneBackdrop(
  nodes: readonly BaseNode[],
  owner: BaseNode,
): Fill[] | null {
  const visible = (node: BaseNode) =>
    (node.components.fills?.fills ?? []).filter(
      (fill) => fill.visible && fill.opacity > 0,
    );
  if (paintsFill(owner)) return visible(owner);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (
    let node = owner.parentId ? byId.get(owner.parentId) : undefined;
    node;
    node = node.parentId ? byId.get(node.parentId) : undefined
  ) {
    const fills = visible(node);
    if (fills.length === 0) continue;
    return fills.every((fill) => fill.paint.type === 'solid') ? fills : null;
  }
  return null;
}

/** A box an import may shorten: a plain frame painting no image. */
function resizable(node: BaseNode): boolean {
  return (
    node.type === 'frame' &&
    !hasComponent(node, 'instance') &&
    !hasComponent(node, 'componentSet') &&
    !(node.components.fills?.fills ?? []).some(
      (fill) => fill.paint.type === 'image',
    )
  );
}

/** Whether a node itself draws anything: content, or a visible paint. */
function paintsItself(node: BaseNode): boolean {
  const { components } = node;
  if (!components.appearance.visible || components.appearance.opacity <= 0)
    return false;
  if (node.type !== 'frame' && node.type !== 'section' && node.type !== 'group')
    return true;
  return (
    (components.fills?.fills ?? []).some(
      (fill) => fill.visible && fill.opacity > 0,
    ) ||
    (components.strokes?.strokes ?? []).some((stroke) => stroke.visible) ||
    (components.effects?.effects ?? []).some((effect) => effect.visible)
  );
}

/**
 * Take the `travel` px band below a pinned scene out of the page: at every
 * level from the scene up to the page, what starts below the band moves up,
 * the parent and what spans the band get shorter, and so does the band inside
 * what spans it. All or nothing: content
 * inside the band, a box that cannot be shortened, or a turned level keeps
 * the page as captured, and the answer says why; null when it was removed.
 */
function removeScrollTravel(
  nodes: readonly BaseNode[],
  sources: Map<string, WebImportLayerNode>,
  page: BaseNode,
  pinned: BaseNode,
  travel: number,
): string | null {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const children = new Map<string, BaseNode[]>();
  for (const node of nodes)
    if (node.parentId !== null)
      children.set(node.parentId, [
        ...(children.get(node.parentId) ?? []),
        node,
      ]);
  const paints = (node: BaseNode): boolean =>
    paintsItself(node) || (children.get(node.id) ?? []).some(paints);
  const moves = new Map<string, number>();
  const shrinks = new Set<string>();
  const turned = (node: BaseNode) =>
    node.components.transform.rotation !== 0 ||
    (node.components.transform.skew ?? 0) !== 0;
  // The band [bottom, bandEnd] in `parent`'s own space, for all it holds but
  // `skip`. A frame spanning the band is shortened, and so is the band inside it.
  const takeOut = (
    parent: BaseNode,
    skip: BaseNode | null,
    bottom: number,
    bandEnd: number,
  ): string | null => {
    for (const sibling of children.get(parent.id) ?? []) {
      if (sibling === skip) continue;
      const { y, height } = sibling.components.transform;
      if (y >= bandEnd - 0.5) moves.set(sibling.id, travel);
      // Nothing painted in the band (a route announcer, an empty wrapper):
      // it stays where it was relative to what follows, never above the band.
      else if (y >= bottom - 0.5 && !paints(sibling))
        moves.set(sibling.id, Math.min(travel, y - bottom));
      else if (y + height <= bottom + 0.5) continue;
      else if (
        y < bottom &&
        y + height >= bandEnd - 0.5 &&
        resizable(sibling)
      ) {
        if (turned(sibling)) return `"${sibling.name}" is turned`;
        const inner = takeOut(sibling, null, bottom - y, bandEnd - y);
        if (inner) return inner;
        shrinks.add(sibling.id);
      } else return `"${sibling.name}" is in it`;
    }
    return null;
  };
  let chain = pinned;
  // Below the scene itself the band is empty space inside its parent.
  let bottom = chain.components.transform.y + chain.components.transform.height;
  while (chain !== page) {
    const parent = chain.parentId ? byId.get(chain.parentId) : undefined;
    if (!parent) return 'it is outside the page';
    if (turned(chain) || turned(parent)) return `"${parent.name}" is turned`;
    const bandEnd = bottom + travel;
    // The band lies inside the parent, or it is not the space it reserved.
    if (bandEnd > parent.components.transform.height + 0.5)
      return `it reaches past "${parent.name}"`;
    const inside = takeOut(parent, chain, bottom, bandEnd);
    if (inside) return inside;
    if (!resizable(parent)) return `"${parent.name}" cannot get shorter`;
    shrinks.add(parent.id);
    const parentHeight = parent.components.transform.height - travel;
    // The parent ends where it did, less the band: its own padding stays.
    bottom = parent.components.transform.y + parentHeight;
    chain = parent;
  }
  for (const [id, by] of moves) {
    const transform = byId.get(id)!.components.transform;
    byId.get(id)!.components.transform = { ...transform, y: transform.y - by };
  }
  for (const id of shrinks) {
    const node = byId.get(id)!;
    node.components.transform = {
      ...node.components.transform,
      height: node.components.transform.height - travel,
    };
    // A min-height that held the band open would put it back.
    const source = sources.get(id);
    if (source?.flow?.minHeight !== undefined) {
      const minHeight = source.flow.minHeight - travel;
      const { minHeight: _held, ...flow } = source.flow;
      sources.set(id, {
        ...source,
        flow: minHeight > 0 ? { ...flow, minHeight } : flow,
      });
    }
  }
  return null;
}

/** Where `node` is on the page, from the page's top; null outside it. */
function pageY(nodes: readonly BaseNode[], page: BaseNode, node: BaseNode) {
  const byId = new Map(nodes.map((each) => [each.id, each]));
  let y = 0;
  for (let at: BaseNode | undefined = node; at !== page; ) {
    if (!at || at.parentId === null) return null;
    y += at.components.transform.y;
    at = byId.get(at.parentId);
  }
  return y;
}

/**
 * Stand each set beside the page, level with its scene, top to bottom; a set
 * that would overlap the one above moves down. A scene outside the page (one
 * inside another scene's screen) has its set after the others.
 */
function placeSets(
  nodes: readonly BaseNode[],
  page: BaseNode,
  scenes: readonly ScrollSceneSet[],
): void {
  const placed = scenes
    .map((scene) => ({
      family: scene.family,
      y: pageY(nodes, page, scene.instance),
      inset: autoFitInset(scene.family, scene.variants),
    }))
    .sort((a, b) => (a.y ?? Infinity) - (b.y ?? Infinity));
  let below = -Infinity;
  for (const { family, y, inset } of placed) {
    const pageTop = page.components.transform.y;
    // The variants stand level with the scene; the set's inset is above them.
    const top =
      y === null
        ? Math.max(pageTop, below)
        : Math.max(pageTop + y - inset, below);
    family.components.transform = normalizeTransformForWrite(family.type, {
      ...family.components.transform,
      y: top,
    });
    below = top + family.components.transform.height + SET_GAP;
  }
}

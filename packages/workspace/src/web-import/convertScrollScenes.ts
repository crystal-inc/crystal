import type { WebImportLayerNode } from '@repo/api-contracts';
import type { ImportWarning } from '@repo/engine/import';
import {
  createBehaviorEntry,
  createInstanceNode,
  createNode,
  type BaseNode,
} from '@repo/engine/nodes';
import { componentLayerId } from '@repo/engine/scene';
import { capturedControlBinding } from './capturedControlBinding';
import { capturedScrollPinScript } from './capturedScrollPin';

type ScrollScene = NonNullable<
  NonNullable<WebImportLayerNode['interaction']>['scrollScene']
>;
export interface ConvertedScrollScene {
  readonly data: ScrollScene;
  readonly variantIds: readonly string[];
}

/** Keep the placed owner, while its complete alternatives become editable native variants. */
export function lowerCapturedScrollScenes(
  nodes: BaseNode[],
  sourceById: ReadonlyMap<string, WebImportLayerNode>,
  rootIds: readonly string[],
  frameIds: Set<string>,
  warnings: ImportWarning[],
): ReadonlyMap<string, ConvertedScrollScene> {
  const result = new Map<string, ConvertedScrollScene>();
  const page = nodes.find((node) => rootIds.includes(node.id));
  if (!page) return result;
  let libraryY = page.components.transform.y;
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
    const family = createNode('frame', {
      componentSet: { defaultVariantId, variantAxes: [] },
      transform: {
        x: page.components.transform.x + page.components.transform.width + 160,
        y: libraryY,
        width: completeVariants.reduce(
          (width, variant) => width + variant.components.transform.width + 80,
          -80,
        ),
        height: Math.max(
          ...completeVariants.map(
            (variant) => variant.components.transform.height,
          ),
        ),
      },
    });
    family.name = `${owner.name} scenes`;
    libraryY += family.components.transform.height + 160;
    const byParent = new Map<string, BaseNode[]>();
    for (const node of nodes) {
      if (!node.parentId) continue;
      const siblings = byParent.get(node.parentId) ?? [];
      siblings.push(node);
      byParent.set(node.parentId, siblings);
    }
    const definitionNodes: BaseNode[] = [family];
    const definitionIds = new Set<string>();
    let variantX = 0;
    for (const variant of completeVariants) {
      variant.parentId = family.id;
      variant.components.componentVariant = { coordinates: {} };
      variant.components.transform = {
        ...variant.components.transform,
        x: variantX,
        y: 0,
      };
      variantX += variant.components.transform.width + 80;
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
    instance.components.instance!.interactiveVariants = true;
    instance.components.appearance = owner.components.appearance;
    if (owner.components.layoutChild)
      instance.components.layoutChild = owner.components.layoutChild;
    owner.components = instance.components;
    frameIds.delete(owner.id);
    // Definitions are additional same-page roots. Only the website remains a placement root.
    const retained = nodes.filter((node) => !definitionIds.has(node.id));
    nodes.splice(0, nodes.length, ...retained, ...definitionNodes);
    result.set(owner.id, {
      data,
      variantIds: completeVariants.map((variant) => variant.id),
    });
  }
  return result;
}

function sceneScript(
  scene: ConvertedScrollScene,
  controls: { id: string; action: string; index?: number }[],
): string {
  return `const data = ${JSON.stringify({ start: scene.data.start, end: scene.data.end, activeEnd: scene.data.activeEnd, top: scene.data.top, initialIndex: scene.data.initialIndex, states: scene.data.states.map((state) => ({ from: state.from })), variantRefs: scene.variantIds.map((_, index) => `variant${index}`), controls })};
${capturedScrollPinScript({ top: scene.data.top, range: scene.data.activeEnd - scene.data.start })}
const placement = pin.placement;
const instanceId = placement.getAttribute('data-crystal-id');
if (!instanceId) return;
let index = data.initialIndex;
const naturalStart = () => pin.naturalTop() - data.top;
const update = () => {
  const offset = window.scrollY - naturalStart();
  let latest = -Infinity;
  index = 0;
  data.states.forEach((state, candidate) => {
    const threshold = state.from - data.start;
    if (offset >= threshold && threshold >= latest) { latest = threshold; index = candidate; }
  });
  const variant = crystal.refs[data.variantRefs[index]];
  crystal.setVariant(instanceId, variant);
  syncControls();
};
${capturedControlBinding(
  'data.controls',
  `update();
  const next = control.action === 'select' ? control.index : Math.max(0, Math.min(data.states.length - 1, index + (control.action === 'next' ? 1 : -1)));
  const from = control.action === 'exit' ? data.end : data.states[next].from;
  window.scrollTo({ top: Math.max(0, naturalStart() + from - data.start), behavior: 'auto' });
  update();`,
)}
window.addEventListener('scroll', update, { passive: true });
window.addEventListener('resize', update);
pin.onLayout(update);
update();
return () => {
  window.removeEventListener('scroll', update);
  window.removeEventListener('resize', update);
  releaseControls();
  pin.dispose();
};`;
}

export function applyScrollSceneBehaviors(
  nodes: readonly BaseNode[],
  sources: ReadonlyMap<string, WebImportLayerNode>,
  scenes: ReadonlyMap<string, ConvertedScrollScene>,
  warnings: ImportWarning[],
): ReadonlySet<string> {
  const byKey = new Map<number, BaseNode>();
  for (const node of nodes) {
    const key = sources.get(node.id)?.interaction?.sourceKey;
    if (key !== undefined) byKey.set(key, node);
  }
  const implemented = new Set<string>();
  for (const node of nodes) {
    const scene = scenes.get(node.id);
    if (!scene) continue;
    const controls: { id: string; action: string; index?: number }[] = [];
    const nodeRefs: Record<string, string> = Object.fromEntries(
      scene.variantIds.map((id, index) => [`variant${index}`, id]),
    );
    for (const control of scene.data.controls) {
      const target = byKey.get(control.sourceKey);
      if (!target) {
        warnings.push({
          nodeId: node.id,
          feature: 'Interaction',
          reason: `Local scene control ${control.sourceKey} was not captured for "${node.name}"`,
        });
        continue;
      }
      implemented.add(target.id);
      const alias = `control${controls.length}`;
      nodeRefs[alias] = target.id;
      controls.push({
        id: alias,
        action: control.action,
        ...(control.index === undefined ? {} : { index: control.index }),
      });
    }
    node.components.behavior = {
      entries: [
        ...(node.components.behavior?.entries ?? []),
        createBehaviorEntry({
          kind: 'scroll',
          title: 'Imported scroll scene',
          nodeRefs,
          js: sceneScript(scene, controls),
        }),
      ],
    };
  }
  return implemented;
}

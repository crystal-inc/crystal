import { generateId } from '@repo/shared';
import { parseBindingTargetKey } from '@repo/engine/tokens';
import {
  cloneNode,
  createNode,
  readPlainText,
  type BaseNode,
  type ComponentPropertyDef,
} from '@repo/engine/nodes';
import {
  concatAffine,
  invertAffine,
  nodeLocalAffine,
  translateAffine,
  transformComponentFromAffine,
  type Affine2D,
} from '@repo/engine/geometry';
import { materializeInstanceRoot } from '@repo/engine/operations';
import {
  deepCloneSubtree,
  generateComponentLayerId,
  nodeSceneTarget,
  resolveInstanceTreeResult,
  resolveEffectiveInstanceBody,
  resolveInstanceAppearanceWrapper,
  materializeInstancePropertyOverrides,
  type SceneTarget,
  type ComponentLayerPath,
} from '@repo/engine/scene';
import {
  getNodeAwareResolutionSnapshot,
  type WorkspaceDoc,
} from '@repo/workspace';
import type { CanvasStateProvider, ClipboardHandler } from '@repo/renderer';
import {
  createInstanceTextLayoutProjection,
  projectInstanceLayoutNode,
  type TextLayoutMetricsProvider,
} from '@repo/renderer/geometry-projection';
import { wrapVariantInComponentSet } from '../operations/component-nodes/wrapVariantInComponentSet';
import { materializeClipboardTokens } from './materializeClipboardTokens';

type ClipboardItems = Parameters<
  NonNullable<
    NonNullable<
      ConstructorParameters<typeof ClipboardHandler>[0]
    >['clipboardTransfer']
  >['capture']
>[1];

/** Copy-time owned foreign appearance; authored same-workspace items stay separate. */
export function materializeClipboardComponents(
  doc: WorkspaceDoc,
  pageId: string,
  state: CanvasStateProvider,
  items: ClipboardItems,
  sourceNodeIds: ReadonlyMap<string, string>,
  metricsProvider?: TextLayoutMetricsProvider | null,
): ClipboardItems {
  const graph = state.getGraph();
  const materializedGeometry = new Set<string>();
  const textProjection = createInstanceTextLayoutProjection(metricsProvider);
  const literal = (node: BaseNode, target: SceneTarget) =>
    materializeClipboardTokens(
      node,
      getNodeAwareResolutionSnapshot(doc, pageId, target),
      doc.tokenStore.getBaseFontSize(),
    );

  const occurrence = (instanceId: string, wrap: boolean): BaseNode[] => {
    const result = resolveInstanceTreeResult({
      pageId,
      graph,
      components: doc.componentIndex,
      instanceId,
      projectLayoutNode: (node, key, source) =>
        projectInstanceLayoutNode(
          textProjection,
          instanceId,
          node,
          key,
          source,
        ),
    });
    if (result.status !== 'resolved')
      throw new Error('Copied component occurrence is unavailable');
    const { tree } = result;
    const rootInstance = tree.root.node;
    const rootSource =
      rootInstance.components.instance &&
      doc.componentIndex.resolveComponentSet({
        pageId,
        nodeId: rootInstance.components.instance.componentSetId,
      });
    const rootVariant =
      rootSource &&
      doc.componentIndex.getVariant({
        pageId: rootSource.address.pageId,
        componentSetId: rootSource.address.nodeId,
        variantId: rootInstance.components.instance!.variantId,
      });
    if (!rootSource || !rootVariant)
      throw new Error('Copied component variant is unavailable');
    const root = cloneNode(
      resolveInstanceAppearanceWrapper(rootInstance),
      'independent',
    );
    root.id = generateId();
    root.parentId = null;
    root.type = 'frame';
    root.components.children = { clipContent: false };
    if (rootInstance.components.layoutChild)
      root.components.layoutChild = cloneNode(
        rootInstance,
        'independent',
      ).components.layoutChild;
    const nodes = [root];
    const contentFor = (
      instance: BaseNode,
      variant: BaseNode,
      target: SceneTarget,
      wrapper: BaseNode,
      world: Affine2D,
      layerPath: ComponentLayerPath,
    ): { nodeId: string; world: Affine2D } => {
      const bodyInput = resolveEffectiveInstanceBody(instance, variant);
      const physicalSources = instance.components.valueSources?.sources;
      if (physicalSources) {
        // Physical appearance composes outside the selected variant body.
        // Preserve the variant's own bindings in the canonical merge below.
        bodyInput.components.valueSources = {
          sources: Object.fromEntries(
            Object.entries(physicalSources).filter(([key]) => {
              const target = parseBindingTargetKey(key);
              return (
                target.kind !== 'appearance' &&
                target.kind !== 'appearance-visibility'
              );
            }),
          ),
        };
      }
      const body = literal(
        materializeInstanceRoot(bodyInput, variant, []),
        target,
      );
      body.id = generateId();
      body.parentId = wrapper.id;
      body.name = 'Body';
      body.components.transform = {
        ...body.components.transform,
        x: 0,
        y: 0,
        rotation: 0,
        skew: 0,
        flipHorizontal: false,
      };
      delete body.components.layoutChild;
      const layout = literal(
        materializeInstanceRoot(instance, variant, []),
        target,
      ).components.children;
      body.components.children = { clipContent: false };
      body.components.componentLayer = { id: generateComponentLayerId() };
      nodes.push(body);
      // The variant's affine is a distinct scope in the canonical occurrence
      // walk. Keeping it on a transparent container preserves text, paths,
      // strokes and clipping without folding scale into primitive dimensions.
      const bridge = concatAffine(
        translateAffine(
          -variant.components.transform.x,
          -variant.components.transform.y,
        ),
        nodeLocalAffine(variant),
      );
      const contentsWorld = concatAffine(world, bridge);
      const transform = transformComponentFromAffine(
        instance.components.transform,
        bridge,
      );
      if (!transform)
        throw new Error('Copied component has invalid variant geometry');
      const firstChild = tree.layers.find(
        (layer) =>
          layer.layerPath.length > layerPath.length &&
          layerPath.every((id, index) => layer.layerPath[index] === id),
      );
      const effectiveVariant = materializeInstancePropertyOverrides(
        variant,
        layerPath,
        rootInstance.components.instanceOverrides?.properties ?? [],
      );
      const clip = effectiveVariant.components.children?.clipContent
        ? firstChild?.clipChain
            .filter((region) => region.node.id === variant.id)
            .at(-1)
        : undefined;
      const clipped = clip
        ? literal(cloneNode(clip.node, 'independent'), target)
        : undefined;
      const contents = createNode('frame', {
        transform,
        children: {
          ...layout,
          clipContent: false,
        },
        componentLayer: { id: generateComponentLayerId() },
        fills: { fills: [] },
      });
      // createNode normalizes authored boxes; this box is already canonical
      // derived occurrence geometry and must reach the exact graph-write path.
      contents.components.transform = transform;
      contents.name = 'Contents';
      let contentParentId = body.id;
      // A nested physical occurrence may own a second clip before the selected
      // variant scope. It clips children, while the body's own surface remains
      // outside that clip, matching the canonical walk's paint order.
      if (layerPath.length > 0 && instance.components.children?.clipContent) {
        const physical = literal(cloneNode(instance, 'independent'), target);
        const clipScope = createNode('frame', {
          transform: { ...body.components.transform },
          children: { clipContent: true },
          ...(physical.components.cornerRadius
            ? { cornerRadius: physical.components.cornerRadius }
            : {}),
          ...(physical.components.cornerSmoothing
            ? { cornerSmoothing: physical.components.cornerSmoothing }
            : {}),
          fills: { fills: [] },
          componentLayer: { id: generateComponentLayerId() },
        });
        clipScope.components.transform = { ...body.components.transform };
        clipScope.name = 'Clip';
        clipScope.parentId = body.id;
        nodes.push(clipScope);
        contentParentId = clipScope.id;
      }
      if (clip && clipped) {
        // Flex can resize the variant clip without changing the retained
        // child scope bridge. Keep those two canonical affines independent.
        const clipTransform = transformComponentFromAffine(
          clipped.components.transform,
          concatAffine(invertAffine(world), clip.worldAffine),
        );
        const childTransform = transformComponentFromAffine(
          instance.components.transform,
          concatAffine(invertAffine(clip.worldAffine), contentsWorld),
        );
        if (!clipTransform || !childTransform)
          throw new Error(
            'Copied component has invalid projected clipping geometry',
          );
        const variantClip = createNode('frame', {
          children: { clipContent: true },
          ...(clipped.components.cornerRadius
            ? { cornerRadius: clipped.components.cornerRadius }
            : {}),
          ...(clipped.components.cornerSmoothing
            ? { cornerSmoothing: clipped.components.cornerSmoothing }
            : {}),
          fills: { fills: [] },
          componentLayer: { id: generateComponentLayerId() },
        });
        variantClip.components.transform = clipTransform;
        variantClip.name = 'Variant clip';
        variantClip.parentId = contentParentId;
        nodes.push(variantClip);
        contentParentId = variantClip.id;
        contents.components.transform = childTransform;
      }
      contents.parentId = contentParentId;
      nodes.push(contents);
      return { nodeId: contents.id, world: contentsWorld };
    };
    const owners = new Map<number, { nodeId: string; world: Affine2D }>([
      [
        0,
        contentFor(
          rootInstance,
          rootVariant,
          tree.root.target,
          root,
          tree.root.worldAffine,
          [],
        ),
      ],
    ]);
    const definitions: ComponentPropertyDef[] = [];
    for (const layer of tree.layers) {
      const owner = owners.get(layer.occurrenceParentKey);
      if (!owner)
        throw new Error('Copied component layer has no occurrence parent');
      const relative = concatAffine(
        invertAffine(owner.world),
        layer.worldAffine,
      );
      const transform = transformComponentFromAffine(
        layer.node.components.transform,
        relative,
      );
      if (!transform)
        throw new Error(
          'Copied component layer has invalid occurrence geometry',
        );
      let node = layer.node.components.instance
        ? cloneNode(resolveInstanceAppearanceWrapper(layer.node), 'independent')
        : cloneNode(layer.node, 'independent');
      node.components.transform = transform;
      let nestedContents: { nodeId: string; world: Affine2D } | undefined;
      if (layer.node.components.instance) {
        if (!layer.activeVariant || !layer.componentSourcePageId)
          throw new Error('Copied nested component variant is unavailable');
        node.components.children = { clipContent: false };
        if (layer.node.components.layoutChild)
          node.components.layoutChild = cloneNode(
            layer.node,
            'independent',
          ).components.layoutChild;

        node.name = layer.sourceNode.name;
      }
      node = literal(node, layer.target);
      node.id = generateId();
      node.parentId = owner.nodeId;
      delete node.components.instance;
      delete node.components.instanceOverrides;
      delete node.components.componentSet;
      delete node.components.componentVariant;
      delete node.components.componentProperties;
      delete node.components.componentPropertyDefs;
      delete node.components.componentPropertyRefs;
      node.components.componentLayer = { id: generateComponentLayerId() };
      // Freeze the resolved occurrence as editable local scalar properties. Each
      // occurrence gets its own default, including explicit layer overrides.
      const refs = layer.sourceNode.components.componentPropertyRefs;
      if (wrap && refs?.visible !== undefined) {
        const id = generateId();
        definitions.push({
          id,
          name: `${node.name} visible`,
          type: 'boolean',
          defaultValue: node.components.appearance.visible,
        });
        node.components.componentPropertyRefs = { visible: id };
      }
      if (wrap && refs?.characters !== undefined && node.components.text) {
        const id = generateId();
        definitions.push({
          id,
          name: `${node.name} text`,
          type: 'text',
          defaultValue: readPlainText(node.components.text.doc),
        });
        node.components.componentPropertyRefs = {
          ...node.components.componentPropertyRefs,
          characters: id,
        };
      }
      nodes.push(node);
      if (layer.node.components.instance)
        nestedContents = contentFor(
          layer.node,
          layer.activeVariant!,
          layer.target,
          node,
          layer.worldAffine,
          layer.layerPath,
        );
      owners.set(
        layer.occurrenceKey,
        nestedContents ?? { nodeId: node.id, world: layer.worldAffine },
      );
    }
    if (!wrap) {
      root.components.componentLayer = { id: generateComponentLayerId() };
      for (const node of nodes) materializedGeometry.add(node.id);
      return nodes;
    }
    const placement = { ...root.components.transform };
    const set = wrapVariantInComponentSet(root);
    set.components.transform = placement;
    set.name = rootInstance.name;
    if (root.components.layoutChild) {
      set.components.layoutChild = root.components.layoutChild;
      delete root.components.layoutChild;
    }
    root.components.transform = {
      ...root.components.transform,
      rotation: 0,
      skew: 0,
      flipHorizontal: false,
    };
    root.name = 'Default';
    if (definitions.length > 0)
      set.components.componentPropertyDefs = { definitions };
    for (const node of [set, ...nodes]) materializedGeometry.add(node.id);
    return [set, ...nodes];
  };

  const convert = (
    nodes: readonly BaseNode[],
    sourceIds: ReadonlyMap<string, string>,
  ): BaseNode[] => {
    const output: BaseNode[] = [];
    const byId = new Map(nodes.map((node) => [node.id, node]));
    for (const node of nodes) {
      const sourceId = sourceIds.get(node.id);
      if (!sourceId) throw new Error('Copied node has no source context');
      if (node.components.instance) {
        let parent = node.parentId ? byId.get(node.parentId) : undefined;
        let inComponent = false;
        while (parent) {
          if (
            parent.components.componentSet ||
            parent.components.componentVariant
          ) {
            inComponent = true;
            break;
          }
          parent = parent.parentId ? byId.get(parent.parentId) : undefined;
        }
        const materialized = occurrence(sourceId, !inComponent);
        const previousRootId = materialized[0]!.id;
        materializedGeometry.delete(previousRootId);
        materializedGeometry.add(node.id);
        materialized[0]!.id = node.id;
        materialized[0]!.parentId = node.parentId;
        // The wrapper/root identity is replaced to preserve authored parent links.
        if (materialized[0]!.components.componentSet)
          materialized[1]!.parentId = node.id;
        else
          for (const child of materialized.slice(1))
            if (child.parentId === previousRootId) child.parentId = node.id;
        output.push(...materialized);
      } else {
        let prepared = literal(node, nodeSceneTarget(sourceId));
        if (
          prepared.components.componentPropertyDefs ||
          prepared.components.componentPropertyRefs?.mainComponent !== undefined
        )
          prepared = cloneNode(prepared, 'variant');
        // A copied definition remains a definition. Swap properties are frozen
        // by the occurrence projection; only scalar definitions remain editable.
        if (prepared.components.componentPropertyDefs)
          prepared.components.componentPropertyDefs.definitions =
            prepared.components.componentPropertyDefs.definitions.filter(
              (def) => def.type !== 'instanceSwap',
            );
        if (
          prepared.components.componentPropertyRefs?.mainComponent !== undefined
        ) {
          prepared.components.componentPropertyRefs = {
            ...prepared.components.componentPropertyRefs,
          };
          delete prepared.components.componentPropertyRefs.mainComponent;
        }
        output.push(prepared);
      }
    }
    return output;
  };

  return items.map((item) => {
    if (item.kind === 'variant') {
      const nodes = deepCloneSubtree(graph, item.variantId, 'independent');
      const originals = [
        graph.getNode(item.variantId)!,
        ...graph.getDescendants(item.variantId),
      ];
      const converted = convert(
        nodes,
        new Map(nodes.map((node, i) => [node.id, originals[i]!.id])),
      );
      if (!converted[0]) throw new Error('Copied variant is unavailable');
      const set = wrapVariantInComponentSet(converted[0]);
      const sourceSet = graph.getNode(item.componentSetId);
      set.name = sourceSet?.name ?? 'Component';
      const definitions =
        sourceSet?.components.componentPropertyDefs?.definitions.filter(
          (def) => def.type !== 'instanceSwap',
        );
      if (definitions?.length)
        set.components.componentPropertyDefs = {
          definitions: definitions.map((def) => ({ ...def })),
        };
      return {
        kind: 'subtree',
        destinationParentId: null,
        rootId: set.id,
        nodes: [set, ...converted],
        materializedGeometryNodeIds: converted
          .filter((node) => materializedGeometry.has(node.id))
          .map((node) => node.id),
      };
    }
    const nodes = convert(item.nodes, sourceNodeIds);
    return {
      ...item,
      destinationParentId: null,
      nodes,
      materializedGeometryNodeIds: nodes
        .filter((node) => materializedGeometry.has(node.id))
        .map((node) => node.id),
    };
  });
}

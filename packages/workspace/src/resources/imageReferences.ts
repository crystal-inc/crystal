import {
  imageOverrideSources,
  imageBodyUse,
  nodeImagePaintSources,
  overriddenImageSource,
  type BaseNode,
} from '@repo/engine/nodes';
import {
  createInstanceLayerLookup,
  type ComponentIndexReader,
  type SceneGraphLike,
} from '@repo/engine/scene';
import { ComponentRegistry } from '../indexes/ComponentRegistry';
import type { WorkspaceDoc } from '../design-document/WorkspaceDoc';

type ImageUse = 'linked' | 'dormant' | 'override-source' | 'required';

const importance = { dormant: 0, linked: 1, 'override-source': 2, required: 3 };

function record(uses: Map<string, ImageUse>, key: string, use: ImageUse): void {
  const current = uses.get(key);
  if (!current || importance[use] > importance[current]) uses.set(key, use);
}

/** Authored override bodies travel with their instance. A missing body matters
 * when its layer exists in the current variant, including nested instances. */
export function instanceOverrideImageUses(
  node: BaseNode,
  graph: SceneGraphLike,
  pageId: string,
  components: ComponentIndexReader,
): ReadonlyMap<string, ImageUse> {
  const uses = new Map<string, ImageUse>();
  const resolved = new Map<string, boolean>();
  let findLayer: ReturnType<typeof createInstanceLayerLookup> | undefined;
  for (const override of node.components.instanceOverrides?.properties ?? []) {
    const keys = imageOverrideSources(override);
    if (!keys.length) continue;
    const path = override.layerPath;
    let use: ImageUse = 'dormant';
    if (node.components.instance && Array.isArray(path)) {
      const address = JSON.stringify(path);
      let active = resolved.get(address);
      if (active === undefined) {
        findLayer ??= createInstanceLayerLookup({
          pageId,
          graph,
          components,
          instanceId: node.id,
        });
        active = path.length === 0 || !!findLayer(path);
        resolved.set(address, active);
      }
      if (active)
        use = overriddenImageSource(override) ? 'override-source' : 'required';
    }
    for (const key of keys) record(uses, key, use);
  }
  return uses;
}

/** A serialized single-page scene has all of its component dependencies in that
 * graph. Build its index only if a consumer encounters image overrides. */
export function createSceneOverrideImageLookup(graph: SceneGraphLike) {
  let components: ComponentRegistry | undefined;
  return (node: BaseNode) => {
    const properties = node.components.instanceOverrides?.properties;
    if (!properties?.some((override) => imageOverrideSources(override).length))
      return [];
    const pageId = 'scene';
    if (!components) {
      components = new ComponentRegistry();
      components.rebuildPage(pageId, graph);
    }
    return instanceOverrideImageUses(node, graph, pageId, components);
  };
}

/** Direct references and active paint overrides always require their bodies. Early
 * .crystal v1 writers could omit a literal image.src override from the archive. */
export function workspaceImageReferences(
  doc: WorkspaceDoc,
): ReadonlyMap<string, ImageUse> {
  const uses = new Map<string, ImageUse>();
  // Loading a Compact page registers its component definitions. A document
  // capture reads every page, so register them all before resolving instances.
  const scenes = doc
    .getPages()
    .map(({ id, sceneGraph }) => ({ id, sceneGraph }));
  for (const { id, sceneGraph } of scenes) {
    for (const node of sceneGraph.getAllNodes().values()) {
      const src = node.components.image?.src;
      if (src && !src.startsWith('data:'))
        record(uses, src, imageBodyUse(src, 'src'));
      for (const key of nodeImagePaintSources(node))
        if (!key.startsWith('data:')) uses.set(key, 'required');
      if (node.components.instanceOverrides?.properties.length) {
        for (const [key, use] of instanceOverrideImageUses(
          node,
          sceneGraph,
          id,
          doc.componentIndex,
        )) {
          if (key.startsWith('data:')) continue;
          record(
            uses,
            key,
            use === 'override-source' && imageBodyUse(key, 'src') === 'linked'
              ? 'linked'
              : use,
          );
        }
      }
    }
  }
  return uses;
}

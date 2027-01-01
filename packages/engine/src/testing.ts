/**
 * Test-only helpers for `@repo/engine`. Import via:
 *
 *   import { createStandaloneSceneGraph } from '@repo/engine/testing';
 *
 * NEVER import this module from production code: the subpath export exists
 * specifically so test-only usage stays visible in imports and lintable
 * out of application code.
 */

import * as Y from 'yjs';
import {
  createNode,
  type CreateNodeInit,
  type CreateNodeOptions,
} from './nodes/factory';
import type {
  BaseNode,
  NodeComponents,
  NodeType,
  TransformComponent,
} from './nodes/types';
import { SceneGraph } from './scene/SceneGraph';
import type { ComponentIndexReader } from './scene/ComponentIndexReader';
import type { ComponentLayerPath } from './scene/componentIdentity';
import type { SceneGraphLike } from './scene/SceneGraphLike';
import type { SceneGraphsByPage } from './scene/SceneGraphLike';
import { hasComponent } from './nodes/guards';
import { TokenStore } from './tokens/TokenStore';

/** A decodable, opaque red 1×1 RGBA image for resource round trips. */
export function redPixelPng() {
  return Uint8Array.from(
    atob(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
    ),
    (char) => char.charCodeAt(0),
  );
}

type CreateTestNodeInit = Partial<
  Omit<NodeComponents, 'transform' | 'appearance'>
> & {
  transform?: Partial<TransformComponent>;
  appearance?: CreateNodeInit['appearance'];
};

const TEST_TRANSFORM: TransformComponent = {
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  rotation: 0,
};

/**
 * Build a node with neutral test geometry. Production code must call
 * `createNode` with the geometry established at its own boundary.
 */
export function createTestNode<Type extends NodeType>(
  type: Type,
  init: CreateTestNodeInit = {},
  options: CreateNodeOptions<NoInfer<Type>> = {},
): BaseNode {
  const { transform, ...componentOverrides } = init;
  return createNode(
    type,
    {
      ...componentOverrides,
      transform: { ...TEST_TRANSFORM, ...transform },
    },
    options,
  );
}

/**
 * Build a standalone `SceneGraph` backed by a throwaway Y.Doc. Suited for
 * unit tests that need the production Yjs-backed graph without spinning up
 * a `WorkspaceDoc`. Writes flow through the observer pipeline exactly like
 * production, so subscriptions fire identically.
 */
export function createStandaloneSceneGraph(): SceneGraph {
  const ydoc = new Y.Doc();
  const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
  return new SceneGraph(ydoc, yNodes, { kind: 'test' });
}

/** Expose one standalone graph through the production page-qualified contract. */
export function createTestSceneGraphsByPage(
  graph: SceneGraphLike,
  pageId = 'page',
): SceneGraphsByPage {
  return {
    getPageIds: () => [pageId],
    scene: (requestedPageId) => {
      if (requestedPageId !== pageId) {
        throw new Error(`Test workspace page not found: ${requestedPageId}`);
      }
      return graph;
    },
  };
}

function componentLayerPath(
  graph: SceneGraphLike,
  node: BaseNode,
  variantId: string,
): ComponentLayerPath | undefined {
  const path: ComponentLayerPath[number][] = [];
  let current: BaseNode | undefined = node;
  const visited = new Set<string>();
  while (current && current.id !== variantId) {
    if (visited.has(current.id)) return undefined;
    visited.add(current.id);
    const logicalId = current.components.componentLayer?.id;
    if (logicalId !== undefined) path.unshift(logicalId);
    current = current.parentId ? graph.getNode(current.parentId) : undefined;
  }
  return current?.id === variantId ? path : undefined;
}

/** Build a scan-backed component reader for one standalone test graph. */
export function createTestComponentIndex(
  graph: SceneGraphLike,
  pageId = 'page',
): ComponentIndexReader {
  return {
    resolveComponentSet: (reference) => {
      const node =
        reference.pageId === pageId
          ? graph.getNode(reference.nodeId)
          : undefined;
      return node && hasComponent(node, 'componentSet')
        ? { address: reference, node, scene: graph }
        : undefined;
    },
    getComponentSet: (address) => {
      const node =
        address.pageId === pageId ? graph.getNode(address.nodeId) : undefined;
      return node && hasComponent(node, 'componentSet') ? node : undefined;
    },
    getVariant: (address) => {
      const node =
        address.pageId === pageId
          ? graph.getNode(address.variantId)
          : undefined;
      return node?.parentId === address.componentSetId &&
        hasComponent(node, 'componentVariant')
        ? node
        : undefined;
    },
    getVariantLayer: (address) => {
      if (address.pageId !== pageId) return undefined;
      const variant = graph.getNode(address.variantId);
      if (
        variant?.parentId !== address.componentSetId ||
        !hasComponent(variant, 'componentVariant')
      ) {
        return undefined;
      }
      return graph.getDescendants(address.variantId).find((node) => {
        const path = componentLayerPath(graph, node, address.variantId);
        return (
          path?.length === address.layerPath.length &&
          path.every((segment, index) => segment === address.layerPath[index])
        );
      });
    },
    getInstances: (address) =>
      address.pageId === pageId
        ? [...graph.getAllNodes().values()]
            .filter(
              (node) =>
                node.components.instance?.componentSetId === address.nodeId,
            )
            .map((node) => ({ pageId, nodeId: node.id }))
        : [],
    getEnclosingComponentSets: (instances) => {
      const sets = new Set<string>();
      for (const instance of instances) {
        if (instance.pageId !== pageId) continue;
        let node = graph.getNode(instance.nodeId);
        while (node) {
          if (hasComponent(node, 'componentSet')) sets.add(node.id);
          node = node.parentId ? graph.getNode(node.parentId) : undefined;
        }
      }
      return [...sets].map((nodeId) => ({ pageId, nodeId }));
    },
  };
}

/**
 * Build a standalone `TokenStore` backed by a throwaway Y.Doc. Suited for
 * unit tests that exercise token semantics without spinning up a
 * `WorkspaceDoc`.
 */
export function createStandaloneTokenStore(): TokenStore {
  const ydoc = new Y.Doc();
  return new TokenStore(
    ydoc,
    ydoc.getMap<Y.Map<unknown>>('tokenSets'),
    ydoc.getMap<Y.Map<unknown>>('themes'),
    ydoc.getMap<Y.Map<unknown>>('themeGroups'),
    ydoc.getMap<string>('activeThemes'),
    ydoc.getMap<string>('tokenSetStatuses'),
    { kind: 'test' },
  );
}

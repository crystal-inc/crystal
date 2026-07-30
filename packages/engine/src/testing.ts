/**
 * Test-only helpers for `@repo/engine`. Import via:
 *
 *   import { createStandaloneSceneGraph } from '@repo/engine/testing';
 *
 * NEVER import this module from production code — the subpath export exists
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
import { VariableStore } from './variables/VariableStore';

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
  options: CreateNodeOptions <NoInfer<Type>> = {},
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

/**
 * Build a standalone `VariableStore` backed by a throwaway Y.Doc. Suited for
 * unit tests that exercise variable semantics without spinning up a
 * `WorkspaceDoc`.
 */
export function createStandaloneVariableStore(): VariableStore {
  const ydoc = new Y.Doc();
  return new VariableStore(
    ydoc,
    ydoc.getMap<Y.Map<unknown>>('sets'),
    ydoc.getMap<Y.Map<unknown>>('modes'),
    ydoc.getMap<Y.Map<unknown>>('collections'),
    ydoc.getMap<string>('activeModes'),
    ydoc.getMap<string>('setStatuses'),
    { kind: 'test' },
  );
}

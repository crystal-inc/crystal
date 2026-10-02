import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import {
  resolveSceneTarget,
  type ComponentIndexReader,
  type SceneGraphLike,
  type SceneTarget,
} from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { useSceneStore } from '@/features/editor/core/stores/scene';

export interface CreationPropertyCaptureContext {
  readonly graph: SceneGraphLike;
  readonly resolution:
    | {
        readonly pageId: string;
        readonly components: ComponentIndexReader;
      }
    | null;
  isTokenResolvable(reference: string): boolean;
}

function isTokenResolvable(doc: WorkspaceDoc, reference: string): boolean {
  const store = doc.tokenStore;
  if (!store) return false;
  try {
    return store.resolve(reference).kind === 'Resolved';
  } catch {
    return false;
  }
}

export function createCreationPropertyCaptureContext(
  doc: WorkspaceDoc,
  page: { readonly id: string },
  graph: SceneGraphLike,
): CreationPropertyCaptureContext {
  return {
    graph,
    resolution: { pageId: page.id, components: doc.componentIndex },
    isTokenResolvable: (reference) =>
      isTokenResolvable(doc, reference),
  };
}

export function currentCreationPropertyCaptureContext(): CreationPropertyCaptureContext | null {
  const graph = useSceneStore.getState().graph;
  if (!graph) return null;
  const doc = getCurrentDoc();
  const page = doc ? findScenePage(doc, graph) : undefined;
  if (doc && page) {
    return createCreationPropertyCaptureContext(doc, page, graph);
  }
  return {
    graph,
    resolution: null,
    isTokenResolvable: () => false,
  };
}

export function creationPropertyNodes(
  targets: Iterable<SceneTarget>,
  context: CreationPropertyCaptureContext,
): readonly BaseNode[] {
  const nodes: BaseNode[] = [];
  for (const target of targets) {
    if (target.kind === 'node') {
      const node = context.graph.getNode(target.nodeId);
      if (!node) continue;
      // Ordinary concrete targets already are their effective property source.
      // Resolving them would also calculate world geometry and ancestor clips,
      // neither of which participates in creation-property capture.
      if (context.resolution === null || !hasComponent(node, 'instance')) {
        nodes.push(node);
        continue;
      }
    }
    if (context.resolution) {
      const resolved = resolveSceneTarget({
        pageId: context.resolution.pageId,
        graph: context.graph,
        components: context.resolution.components,
        target,
      });
      if (resolved) nodes.push(resolved.node);
    }
  }
  return nodes;
}

export function currentCreationPropertyNodes(
  targets: Iterable<SceneTarget>,
): readonly BaseNode[] {
  const context = currentCreationPropertyCaptureContext();
  return context ? creationPropertyNodes(targets, context) : [];
}

export function isCurrentTokenResolvable(reference: string): boolean {
  return (
    currentCreationPropertyCaptureContext()?.isTokenResolvable(reference) ??
    false
  );
}

import type { SceneSnapshot, Page } from './SceneGraph';
import type { BaseNode } from '../nodes/types';

export interface SerializedSceneSnapshot {
  formatVersion: 1;
  nodes: Record<string, BaseNode>;
  pages?: Page[];
  pageChildren?: Record<string, string[]>;
  activePageId?: string;
  /** @deprecated Legacy field — kept for backwards-compatible deserialization. */
  rootIds?: string[];
}

export function serializeSnapshot(snapshot: SceneSnapshot): SerializedSceneSnapshot {
  const nodes: Record<string, BaseNode> = {};
  for (const [id, node] of snapshot.nodes) {
    nodes[id] = node;
  }

  const pageChildren: Record<string, string[]> | undefined =
    snapshot.pageChildren
      ? Object.fromEntries(
          Array.from(snapshot.pageChildren.entries()).map(([k, v]) => [k, [...v]]),
        )
      : undefined;

  return {
    formatVersion: 1,
    nodes,
    pages: snapshot.pages ? [...snapshot.pages] : undefined,
    pageChildren,
    activePageId: snapshot.activePageId,
  };
}

export function deserializeSnapshot(data: SerializedSceneSnapshot): SceneSnapshot {
  const nodes = new Map<string, BaseNode>(Object.entries(data.nodes));

  // New format: pages + pageChildren
  if (data.pages && data.pageChildren && data.activePageId) {
    return {
      nodes,
      pages: [...data.pages],
      pageChildren: new Map(
        Object.entries(data.pageChildren).map(([k, v]) => [k, [...v]]),
      ),
      activePageId: data.activePageId,
    };
  }

  // Legacy format: rootIds → single default page
  const rootIds = data.rootIds ?? [];
  const defaultPage: Page = { id: 'page_1', name: 'Page 1' };
  return {
    nodes,
    pages: [defaultPage],
    pageChildren: new Map([['page_1', [...rootIds]]]),
    activePageId: 'page_1',
  };
}

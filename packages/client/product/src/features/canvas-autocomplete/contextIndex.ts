import { readPlainText, type BaseNode } from '@repo/engine/nodes';
import type { WorkspacePage } from '@repo/workspace';
import { styleSnapshot } from './styleProperties';

export interface ContextElement {
  readonly id: string;
  readonly name: string;
  readonly type: BaseNode['type'];
  readonly parentId: string | null;
  readonly path: readonly string[];
  readonly text: readonly string[];
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
  readonly radius: number | null;
  readonly radiusSource: string | null;
  readonly circular: boolean;
  readonly visible: boolean;
  readonly opacity: number;
  readonly smoothing: number | null;
  readonly styles: Readonly<Record<string, unknown>>;
  readonly childCount: number;
  readonly children: readonly {
    id: string;
    name: string;
    type: BaseNode['type'];
    text: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }[];
}

export interface ContextChange {
  readonly before?: ContextElement;
  readonly after?: ContextElement;
}

/** Materialized page evidence. Only changed nodes and their ancestors are refreshed. */
export function createCanvasContextIndex(page: WorkspacePage) {
  const graph = page.sceneGraph;
  const entries = new Map<string, ContextElement>();
  const listeners = new Set<(changes: readonly ContextChange[]) => void>();
  const describe = (node: BaseNode): ContextElement => {
    const t = node.components.transform;
    const radius = node.components.cornerRadius?.cornerRadius;
    const uniform = radius?.kind === 'uniform' ? radius.value : null;
    const text: string[] = [];
    for (const child of [node, ...graph.getChildren(node.id).slice(0, 6)]) {
      if (child.components.text)
        text.push(readPlainText(child.components.text.doc).slice(0, 120));
      else if (child.id !== node.id) text.push(child.name.slice(0, 60));
    }
    return {
      id: node.id,
      name: node.name.slice(0, 80),
      type: node.type,
      parentId: node.parentId,
      path: graph
        .getAncestors(node.id)
        .slice(0, 4)
        .reverse()
        .map((n) => n.name.slice(0, 60)),
      text: text.slice(0, 3).map((value) => value.slice(0, 80)),
      x: t.x,
      y: t.y,
      width: t.width,
      height: t.height,
      rotation: t.rotation,
      radius: uniform,
      radiusSource:
        node.components.valueSources?.sources['cornerRadius:all']?.source ??
        null,
      circular:
        uniform !== null &&
        uniform > 0 &&
        uniform >= Math.min(t.width, t.height) / 2,
      visible: node.components.appearance.visible,
      opacity: node.components.appearance.opacity,
      smoothing: node.components.cornerSmoothing?.cornerSmoothing ?? null,
      styles: styleSnapshot(node),
      childCount: graph.getChildIds(node.id).length,
      children: graph
        .getChildren(node.id)
        .slice(0, 6)
        .map((child) => ({
          id: child.id,
          name: child.name.slice(0, 60),
          type: child.type,
          text: child.components.text
            ? readPlainText(child.components.text.doc).slice(0, 80)
            : '',
          x: child.components.transform.x,
          y: child.components.transform.y,
          width: child.components.transform.width,
          height: child.components.transform.height,
        })),
    };
  };
  for (const node of graph.getAllNodes().values())
    entries.set(node.id, describe(node));
  const stop = graph.subscribeAll((dirtyIds) => {
    const ids = new Set(dirtyIds);
    for (const id of [...ids]) {
      const before = entries.get(id);
      const current = graph.getNode(id);
      if (
        before &&
        current &&
        (before.name !== current.name.slice(0, 80) ||
          before.parentId !== current.parentId)
      ) {
        for (const child of graph.getDescendants(id)) ids.add(child.id);
      }
      const oldParent = entries.get(id)?.parentId;
      if (oldParent) ids.add(oldParent);
      for (const parent of graph.getAncestors(id)) ids.add(parent.id);
    }
    const changes: ContextChange[] = [];
    for (const id of ids) {
      const before = entries.get(id);
      const node = graph.getNode(id);
      const after = node ? describe(node) : undefined;
      if (after) entries.set(id, after);
      else entries.delete(id);
      if (JSON.stringify(before) !== JSON.stringify(after))
        changes.push({ before, after });
    }
    if (changes.length) for (const listener of listeners) listener(changes);
  });
  return {
    entries: () => entries as ReadonlyMap<string, ContextElement>,
    subscribe(listener: (changes: readonly ContextChange[]) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      stop();
      listeners.clear();
      entries.clear();
    },
  };
}

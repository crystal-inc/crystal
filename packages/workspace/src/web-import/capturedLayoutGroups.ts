import type { BaseNode } from '@repo/engine/nodes';

interface Route {
  familyId: string;
  path: readonly string[];
}
interface LayoutGroup {
  frames: BaseNode[];
  component: boolean;
  depth: number;
}

/** Corresponding variant frames must gain the same intermediate layer paths. */
export function capturedLayoutGroups(
  nodes: readonly BaseNode[],
  frameIds: ReadonlySet<string>,
): LayoutGroup[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const ancestry = new Map<string, { depth: number; route: Route | null }>();
  const locate = (node: BaseNode): { depth: number; route: Route | null } => {
    const cached = ancestry.get(node.id);
    if (cached) return cached;
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    const above = parent ? locate(parent) : undefined;
    const route =
      node.components.componentVariant && node.parentId
        ? { familyId: node.parentId, path: [] }
        : above?.route && node.components.componentLayer
          ? {
              familyId: above.route.familyId,
              path: [...above.route.path, node.components.componentLayer.id],
            }
          : null;
    const result = { depth: (above?.depth ?? -1) + 1, route };
    ancestry.set(node.id, result);
    return result;
  };
  const groups = new Map<string, LayoutGroup>();
  for (const frame of nodes) {
    if (!frameIds.has(frame.id)) continue;
    const { depth, route } = locate(frame);
    const key = route ? JSON.stringify([route.familyId, route.path]) : frame.id;
    const group = groups.get(key) ?? {
      frames: [],
      component: route !== null,
      depth,
    };
    group.frames.push(frame);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.depth - a.depth);
}

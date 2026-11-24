import type { SourceImportPage } from '@repo/engine/import';

/** An imported page whose top-level content starts at `target` instead of where it was captured. */
export function movePageRootsTo(
  page: SourceImportPage,
  target: { readonly x: number; readonly y: number },
): SourceImportPage {
  const rootIds = new Set(page.rootIds);
  const roots = page.nodes.filter((node) => rootIds.has(node.id));
  if (roots.length === 0) return page;
  const dx = target.x - Math.min(...roots.map((n) => n.components.transform.x));
  const dy = target.y - Math.min(...roots.map((n) => n.components.transform.y));
  return {
    ...page,
    nodes: page.nodes.map((node) =>
      node.parentId === null
        ? {
            ...node,
            components: {
              ...node.components,
              transform: {
                ...node.components.transform,
                x: node.components.transform.x + dx,
                y: node.components.transform.y + dy,
              },
            },
          }
        : node,
    ),
  };
}

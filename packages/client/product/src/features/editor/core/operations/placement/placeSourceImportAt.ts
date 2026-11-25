import type { SourceImportIR } from '@repo/engine/import';

/**
 * An import whose first page lands with its lead root (the first declared
 * root) at `place`, named `name`. Every other top-level node keeps its offset
 * from the lead root; nothing below the top level moves.
 */
export function placeSourceImportAt(
  ir: SourceImportIR,
  place: { readonly x: number; readonly y: number },
  name: string,
): SourceImportIR {
  const [page, ...rest] = ir.pages;
  if (!page) return ir;
  const lead = page.nodes.find((node) => node.id === page.rootIds[0]);
  const anchor = lead?.components.transform ?? { x: 0, y: 0 };
  const dx = place.x - anchor.x;
  const dy = place.y - anchor.y;
  const nodes = page.nodes.map((node) => {
    if (node.parentId !== null) return node;
    const { transform } = node.components;
    return {
      ...node,
      name: node === lead ? name : node.name,
      components: {
        ...node.components,
        transform: { ...transform, x: transform.x + dx, y: transform.y + dy },
      },
    };
  });
  return { ...ir, pages: [{ ...page, nodes }, ...rest] };
}

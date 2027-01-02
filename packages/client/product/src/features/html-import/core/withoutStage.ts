import type { SourceImportIR } from '@repo/engine/import';

/** The designs a stage holds (`HtmlDesign.stage`), each a frame of its own where it stood. */
export function withoutStage(ir: SourceImportIR): SourceImportIR {
  return {
    ...ir,
    pages: ir.pages.map((page) => {
      const stages = new Set(page.rootIds);
      const nodes = page.nodes.flatMap((node) =>
        stages.has(node.id)
          ? []
          : node.parentId !== null && stages.has(node.parentId)
            ? { ...node, parentId: null }
            : node,
      );
      return {
        ...page,
        nodes,
        rootIds: nodes.flatMap(({ id, parentId }) =>
          parentId === null ? id : [],
        ),
      };
    }),
  };
}

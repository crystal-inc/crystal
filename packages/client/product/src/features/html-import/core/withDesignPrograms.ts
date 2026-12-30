import type { SourceImportIR } from '@repo/engine/import';
import type { BaseNode } from '@repo/engine/nodes';
import type { ProgramDefinition } from '@repo/paint';
import type { HtmlDesignProgram } from './htmlDesignFormat';

/**
 * Gives the layers that stand for shaders those shaders, as their fill or an effect on them, and
 * their own names.
 */
export function withDesignPrograms(
  ir: SourceImportIR,
  programs: ReadonlyMap<string, HtmlDesignProgram>,
): SourceImportIR {
  const used = new Map<string, ProgramDefinition>();
  const filled = (node: BaseNode): BaseNode => {
    const program = programs.get(node.name);
    if (!program) return node;
    const { definition, name } = program;
    if (definition.role === 'effect') {
      used.set(definition.id, definition);
      return {
        ...node,
        name,
        components: {
          ...node.components,
          effects: {
            effects: [
              ...(node.components.effects?.effects ?? []),
              {
                type: 'program',
                programId: definition.id,
                inputs: {},
                visible: true,
              },
            ],
          },
        },
      };
    }
    const fills = node.components.fills?.fills ?? [];
    // The stand-in is a gradient, painted last: over the layer's own background.
    const at = fills.findLastIndex(({ paint }) => /gradient/.test(paint.type));
    if (at < 0) return { ...node, name };
    used.set(definition.id, definition);
    return {
      ...node,
      name,
      components: {
        ...node.components,
        fills: {
          ...node.components.fills,
          fills: fills.with(at, {
            ...fills[at]!,
            paint: { type: 'program', programId: definition.id, inputs: {} },
          }),
        },
      },
    };
  };
  const pages = ir.pages.map((page) => ({
    ...page,
    nodes: page.nodes.map(filled),
  }));
  return { ...ir, pages, programs: [...used.values()] };
}

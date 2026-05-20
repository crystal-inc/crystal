import { parseSync, type INode } from 'svgson';
import type { ParseSvgOptions, ParseSvgResult } from './types';
import { resolveRootSize, buildRootFrame } from './buildFrameNode';
import { walk, type WalkContext } from './walker';
import { createSkipReport } from './skipReport';

export async function parseSvg(svgString: string, _opts: ParseSvgOptions = {}): Promise<ParseSvgResult> {
  const ast = parseSync(svgString);
  if (ast.name !== 'svg') {
    throw new Error(`Expected root <svg> element, got <${ast.name}>`);
  }
  const size = resolveRootSize(ast.attributes);
  const root = buildRootFrame(size);

  const report = createSkipReport();
  const ctx: WalkContext = {
    transform: '',
    defs: collectDefs(ast),
    report,
    inheritedStyle: {},
  };
  const children = walk(ast, ctx);

  // Transient — caller extracts and detaches before persisting.
  (root as { _children?: unknown })._children = children;

  return {
    tree: root,
    skipReport: report.build(),
  };
}

function collectDefs(node: INode): Map<string, INode> {
  const defs = new Map<string, INode>();
  function visit(n: INode) {
    if (n.name === 'defs') {
      for (const child of n.children ?? []) {
        const id = child.attributes.id;
        if (id) defs.set(id, child);
      }
    }
    for (const child of n.children ?? []) visit(child);
  }
  visit(node);
  return defs;
}

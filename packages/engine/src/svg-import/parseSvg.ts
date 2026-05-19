import { parseSync } from 'svgson';
import type { ParseSvgOptions, ParseSvgResult } from './types';
import { resolveRootSize, buildRootFrame } from './buildFrameNode';

export async function parseSvg(svgString: string, _opts: ParseSvgOptions = {}): Promise<ParseSvgResult> {
  const ast = parseSync(svgString);
  if (ast.name !== 'svg') {
    throw new Error(`Expected root <svg> element, got <${ast.name}>`);
  }
  const size = resolveRootSize(ast.attributes);
  const tree = buildRootFrame(size);
  return {
    tree,
    skipReport: { skipped: [] },
  };
}

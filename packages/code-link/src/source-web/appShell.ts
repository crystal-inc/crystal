import { readHtml } from './html';
import type { WebNode, WebReadContext } from './model';

/** Retain a Vite/CLI shell's mount element, body attributes and linked styles on each source route. */
export function inAppShell(
  ctx: WebReadContext,
  componentFile: string,
  nodes: WebNode[],
) {
  const shell = readHtml(ctx);
  const selectors = new Set<string>();
  const dir = ctx.file.slice(0, ctx.file.lastIndexOf('/') + 1);
  for (const entry of [
    'main.tsx',
    'main.jsx',
    'main.ts',
    'main.js',
    'index.tsx',
    'index.jsx',
    'index.ts',
    'index.js',
  ]) {
    for (const prefix of ['', 'src/']) {
      const script = ctx.sources.get(dir + prefix + entry);
      if (!script) continue;
      for (const match of script.matchAll(
        /(?:getElementById\(\s*['"]|(?:mount|querySelector)\(\s*['"]#)([\w-]+)['"]/g,
      ))
        selectors.add(match[1]!);
    }
  }
  if (!selectors.size) {
    selectors.add('root');
    selectors.add('app');
  }
  const angular = ctx.sources
    .get(componentFile)
    ?.match(/\bselector\s*:\s*['"]([\w-]+)['"]/);
  function mount(items: WebNode[]): boolean {
    for (const item of items) {
      if (
        (item.attrs?.id && selectors.has(item.attrs.id)) ||
        (angular && item.tag === angular[1])
      ) {
        item.children = nodes;
        return true;
      }
      if (item.children && mount(item.children)) return true;
    }
    return false;
  }
  return mount(shell) ? shell : nodes;
}

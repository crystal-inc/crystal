import type { WebNode, WebReadContext } from './model';
import { resolveProjectFile } from './routes';

/** Resolve a static, local <img src="…svg"> through the same parser as inline SVG. */
export async function expandSourceVectors(
  nodes: WebNode[],
  sources: ReadonlyMap<string, string>,
  issue: (message: string) => void,
) {
  const parsed = new Map<string, WebNode | null>();
  async function visit(items: WebNode[]) {
    for (let index = 0; index < items.length; index++) {
      const item = items[index]!;
      const src = item.attrs?.src;
      if (item.tag === 'img' && src && /\.svg(?:[?#]|$)/i.test(src)) {
        const ref = /^[./@~]/.test(src) ? src : './' + src;
        const path =
          resolveProjectFile(sources, item.source.file, ref) ??
          (src.startsWith('/')
            ? resolveProjectFile(sources, item.source.file, '/public' + src)
            : undefined);
        if (!path) continue;
        if (!parsed.has(path)) {
          const { readHtml } = await import('./html');
          const ctx: WebReadContext = {
            file: path,
            text: sources.get(path)!,
            props: {},
            slots: [],
            exportName: 'default',
            sources,
            render: () => [],
            resolve: () => undefined,
            stylesheet: () => {},
            issue: (at, msg) => issue(at.file + ': ' + msg),
          };
          parsed.set(path, readHtml(ctx).find((n) => n.tag === 'svg') ?? null);
        }
        const svg = parsed.get(path);
        if (svg) {
          const attributes = { ...item.attrs };
          delete attributes.src;
          items[index] = { ...svg, attrs: { ...svg.attrs, ...attributes } };
        }
      } else if (item.children) await visit(item.children);
    }
  }
  await visit(nodes);
}

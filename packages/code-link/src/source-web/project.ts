import { discoverRoutes, resolveProjectFile } from './routes';
import { expandSourceVectors } from './sourceVectors';
import { unresolvedNode } from './unresolved';
import type {
  SourceRef,
  StaticValue,
  WebNode,
  WebReadContext,
  WebSourceScreen,
} from './model';
export type { SourceRef, WebNode, WebSourceScreen } from './model';

type Reader = (ctx: WebReadContext) => WebNode[];
type Family = 'html' | 'angular' | 'svelte' | 'vue' | 'jsx';

function family(file: string, text: string): Family {
  if (/\.html?$/i.test(file)) return 'html';
  if (file.endsWith('.svelte')) return 'svelte';
  if (file.endsWith('.vue')) return 'vue';
  return file.endsWith('.ts') && /@Component\s*\(/.test(text)
    ? 'angular'
    : 'jsx';
}

async function readerFor(kind: Family): Promise<Reader> {
  switch (kind) {
    case 'jsx':
      return (await import('./jsx')).createJsxReader();
    case 'svelte':
      return (await import('./svelte')).readSvelte;
    case 'vue':
      return (await import('./vue')).readVue;
    case 'angular':
      return (await import('./angular')).readAngular;
    case 'html': {
      const { readHtml } = await import('./html');
      return readHtml;
    }
  }
}

const MAX_INSTANCES = 1500;
const MAX_NODES = 12000;
// Bound the retained source trees by their size. Many small routes may cost
// less than a single catalog page.
const MAX_PROJECT_NODES = 768_000;

export async function* readWebScreens(
  sources: ReadonlyMap<string, string>,
  issue: (message: string) => void,
): AsyncGenerator<WebSourceScreen> {
  const routes = await discoverRoutes(sources, issue);
  if (!routes.length)
    issue('No web screens were found in the selected project.');
  let projectNodes = 0;
  for (const route of routes) {
    const text = sources.get(route.file)!;
    const kind = family(route.file, text);
    let read: Reader;
    try {
      read = await readerFor(kind);
    } catch (error) {
      issue(
        route.file +
          ': Unable to load the source reader: ' +
          (error instanceof Error ? error.message : String(error)),
      );
      continue;
    }
    const stack = new Set<string>();
    const styles = new Set<string>();
    const cssFiles = new Set<string>();
    let instances = 0;
    const report = (at: SourceRef, why: string) => issue(at.file + ': ' + why);
    function stylesheet(css: string, file: string, scope?: string) {
      if (file.endsWith('.css')) {
        const key = JSON.stringify([file, scope]);
        if (cssFiles.has(key)) return;
        cssFiles.add(key);
      }
      // Only plain local imports can be flattened without changing cascade conditions.
      const body = css.replace(
        /@import\s+(?:url\(\s*)?["']([^"']+)["']\s*\)?\s*([^;]*);/gi,
        (_, name: string, conditions: string) => {
          if (/^tailwindcss(?:\/|$)/.test(name)) return _;
          const target = resolveProjectFile(
            sources,
            file,
            /^[./~@]/.test(name) ? name : './' + name,
          );
          if (target && !conditions.trim())
            stylesheet(sources.get(target)!, target);
          else issue(file + ': Stylesheet import unavailable: ' + name);
          return '';
        },
      );
      if (/\.(?:scss|sass|less)$/.test(file))
        issue(file + ': Stylesheet preprocessing is unavailable.');
      styles.add(body);
    }
    function render(
      file: string,
      exportName: string,
      props: Readonly<Record<string, StaticValue>>,
      slots: WebNode[],
      at: SourceRef,
    ): WebNode[] {
      const key = file + '#' + exportName;
      if (++instances > MAX_INSTANCES || stack.size >= 64)
        throw new RangeError('Component expansion limit reached');
      if (stack.has(key))
        return unresolvedNode(
          report,
          at,
          'Recursive component: ' + exportName,
          slots,
        );
      const content = sources.get(file);
      if (content === undefined || family(file, content) !== kind)
        return unresolvedNode(
          report,
          at,
          'Unsupported component: ' + file,
          slots,
        );
      stack.add(key);
      try {
        return read({
          file,
          text: content,
          exportName,
          props,
          slots,
          sources,
          stylesheet,
          issue: report,
          resolve: (name) => resolveProjectFile(sources, file, name),
          render(name, symbol, values, children, origin) {
            const target = resolveProjectFile(sources, file, name);
            return target
              ? render(target, symbol, values, children, origin)
              : unresolvedNode(
                  report,
                  origin,
                  'Unresolved component: ' + name,
                  children,
                );
          },
        });
      } finally {
        stack.delete(key);
      }
    }
    try {
      for (const file of route.styles) stylesheet(sources.get(file)!, file);
      const at = { file: route.file, start: 0, end: text.length };
      let nodes = render(route.file, route.entry, {}, [], at);
      for (const layout of route.layouts)
        nodes = render(layout.file, layout.entry, {}, nodes, at);
      const shell =
        kind !== 'html'
          ? (resolveProjectFile(sources, route.file, '/index.html') ??
            resolveProjectFile(sources, route.file, '/src/index.html'))
          : undefined;
      if (shell) {
        const { inAppShell } = await import('./appShell');
        nodes = inAppShell(
          {
            file: shell,
            text: sources.get(shell)!,
            exportName: 'default',
            props: {},
            slots: [],
            sources,
            stylesheet,
            issue: report,
            resolve: (name) => resolveProjectFile(sources, shell, name),
            render: () => [],
          },
          route.file,
          nodes,
        );
      }
      if (kind === 'html' && /<script[\s>]/i.test(text)) {
        const { readJquery } = await import('./jquery');
        readJquery(
          {
            file: route.file,
            text,
            exportName: 'default',
            props: {},
            slots: [],
            sources,
            resolve: (name) => resolveProjectFile(sources, route.file, name),
            render: () => [],
            stylesheet,
            issue: report,
          },
          nodes,
        );
      }
      let count = 0;
      function check(items: WebNode[], depth: number) {
        for (const item of items) {
          if (++count > MAX_NODES || depth > 120)
            throw new RangeError('Screen exceeds the layout limit');
          if (item.children) check(item.children, depth + 1);
        }
      }
      check(nodes, 0);
      await expandSourceVectors(nodes, sources, issue);
      count = 0;
      check(nodes, 0);
      if (!nodes.length) {
        issue(route.file + ': No visible source nodes.');
        continue;
      }
      if (projectNodes + count > MAX_PROJECT_NODES) {
        issue(
          'The project exceeds the total layout node limit. Remaining screens were omitted.',
        );
        break;
      }
      projectNodes += count;
      yield {
        file: route.file,
        title: route.title,
        nodes,
        styles: [...styles],
      };
    } catch (error) {
      issue(
        route.file +
          ': ' +
          (error instanceof Error
            ? error.message
            : 'Unable to read this screen.'),
      );
    }
  }
}

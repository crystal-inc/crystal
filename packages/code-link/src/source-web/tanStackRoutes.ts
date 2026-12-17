import type * as t from '@babel/types';
import { parseJsxModule, walkJsxAst } from './jsxModule';
import type { RouteComponent, SourceRoute } from './routes';
import { objectMember, readTanStackDeclaration } from './tanStackDeclaration';

const ROOT = '__root__';

interface FileRoute {
  /** The router's route ID retains pathless parents and index trailing slashes. */
  id: string;
  component?: RouteComponent;
  shell?: RouteComponent;
  lazy: boolean;
}

function componentOption(
  file: string,
  options: t.ObjectExpression | undefined,
  name: string,
) {
  const value = options && objectMember(options, name);
  if (!value) return;
  if (value.type === 'Identifier')
    return { file, entry: '<local:' + value.name + '>' };
  if (
    value.type === 'FunctionExpression' ||
    value.type === 'ArrowFunctionExpression' ||
    value.type === 'ObjectMethod'
  )
    return { file, entry: '<component:' + value.start + '>' };
}

function fileRoute(
  file: string,
  text: string,
  issue: (message: string) => void,
): FileRoute | undefined {
  const declaration = readTanStackDeclaration(parseJsxModule(text, file));
  if (!declaration) return;
  const id = declaration.root ? ROOT : declaration.id;
  if (!id || (!declaration.root && !id.startsWith('/'))) {
    issue(file + ': File route has no static route ID');
    return;
  }
  return {
    id,
    lazy: declaration.lazy,
    component: componentOption(file, declaration.options, 'component'),
    shell: declaration.root
      ? componentOption(file, declaration.options, 'shellComponent')
      : undefined,
  };
}

/** The optional generated type table contains the router's actual public URLs, including escaped and virtual segments. */
function generatedPaths(file: string, text: string): Map<string, string> {
  const paths = new Map<string, string>();
  const module = parseJsxModule(text, file);
  walkJsxAst(module.body, (node) => {
    if (
      node.type !== 'TSInterfaceDeclaration' ||
      node.id.name !== 'FileRoutesByPath'
    )
      return;
    for (const member of node.body.body) {
      if (
        member.type !== 'TSPropertySignature' ||
        member.key.type !== 'StringLiteral'
      )
        continue;
      const properties = member.typeAnnotation?.typeAnnotation;
      if (properties?.type !== 'TSTypeLiteral') continue;
      for (const prop of properties.members) {
        if (
          prop.type !== 'TSPropertySignature' ||
          prop.key.type !== 'Identifier' ||
          prop.key.name !== 'fullPath'
        )
          continue;
        const literal = prop.typeAnnotation?.typeAnnotation;
        if (
          literal?.type === 'TSLiteralType' &&
          literal.literal.type === 'StringLiteral'
        )
          paths.set(member.key.value, literal.literal.value);
      }
    }
    return false;
  });
  return paths;
}

function physicalUrl(id: string) {
  return (
    '/' +
    id
      .split('/')
      .filter((part) => part && !part.startsWith('_') && !/^\(.*\)$/.test(part))
      .map((part) => part.replace(/_$/, '').replace(/\[([^\]]+)\]/g, '$1'))
      .join('/')
  );
}

function parentIds(id: string) {
  // An index's own path (without its final slash) is also its parent layout.
  const parents: string[] = [];
  let end = id.lastIndexOf('/');
  while (end > 0) {
    parents.push(id.slice(0, end));
    end = id.lastIndexOf('/', end - 1);
  }
  return parents;
}

export function tanStackRoutes(
  sources: ReadonlyMap<string, string>,
  files: readonly string[],
  trees: readonly string[],
  reserve: (file: string) => boolean,
  issue: (message: string) => void,
): SourceRoute[] {
  const byId = new Map<string, FileRoute>();
  for (const file of files) {
    if (!reserve(file)) continue;
    try {
      const route = fileRoute(file, sources.get(file)!, issue);
      if (!route) continue;
      const previous = byId.get(route.id);
      // Critical and .lazy files name the same route. The lazy component owns its UI.
      if (!previous) byId.set(route.id, route);
      else if (route.lazy && route.component)
        previous.component = route.component;
      else if (previous.lazy && !route.lazy)
        byId.set(route.id, {
          ...route,
          component: previous.component ?? route.component,
        });
      else issue(file + ': Duplicate file route ID ' + route.id);
    } catch {
      issue(file + ': File route declaration could not be read');
    }
  }
  if (!byId.size) return [];
  const urls = new Map<string, string>();
  for (const tree of trees) {
    if (!reserve(tree)) continue;
    try {
      for (const [id, url] of generatedPaths(tree, sources.get(tree)!))
        urls.set(id, url);
    } catch {
      issue(tree + ': Generated route paths could not be read');
    }
  }
  const root = byId.get(ROOT);
  const screens = new Map<string, SourceRoute>();
  // Insert parents first: an index at the same URL replaces its parent as the screen.
  const ordered = [...byId.values()].sort((a, b) => a.id.length - b.id.length);
  for (const route of ordered) {
    if (!route.component) continue;
    const isRoot = route.id === ROOT;
    const segment = route.id.split('/').at(-1)!;
    const title = isRoot
      ? '/'
      : (urls.get(route.id) ?? physicalUrl(route.id)).replace(/\/$/, '') || '/';
    // A pathless route only wraps children. Its generated fullPath equals its parent's.
    if (
      !isRoot &&
      (segment.startsWith('_') || /^\(.*\)$/.test(segment)) &&
      title === physicalUrl(route.id)
    )
      continue;
    const layouts: RouteComponent[] = [];
    if (!isRoot) {
      for (const id of parentIds(route.id)) {
        const parent = byId.get(id)?.component;
        if (parent) layouts.push(parent);
      }
      if (root?.component) layouts.push(root.component);
    }
    if (root?.shell) layouts.push(root.shell);
    if (isRoot && screens.has('/')) continue;
    screens.set(title, { ...route.component, title, layouts, styles: [] });
  }
  return [...screens.values()].sort((a, b) =>
    a.title < b.title ? -1 : a.title > b.title ? 1 : 0,
  );
}

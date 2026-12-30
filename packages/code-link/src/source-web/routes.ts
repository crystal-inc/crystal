import type { WebReadContext } from './model';

const MODULE_EXTENSIONS = [
  '.tsx',
  '.ts',
  '.jsx',
  '.js',
  '.mjs',
  '.mts',
  '.json',
  '.vue',
  '.svelte',
  '.css',
  '.html',
];
const directory = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
const filename = (path: string) => path.slice(path.lastIndexOf('/') + 1);

export function normalizeSourcePath(path: string) {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..') {
      if (!parts.length) return;
      parts.pop();
    } else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

function projectPathCandidates(
  sources: ReadonlyMap<string, string>,
  from: string,
  specifier: string,
) {
  if (/^(?:[a-z]+:|\/\/)|[\\\0]/i.test(specifier)) return [];
  const name = specifier.split(/[?#]/, 1)[0]!;
  const base = packageDirectory(sources, from);
  return name.startsWith('.')
    ? [directory(from) + name]
    : name.startsWith('/')
      ? [base + name.slice(1), name.slice(1)]
      : name.startsWith('$lib/')
        ? [base + 'src/lib/' + name.slice(5)]
        : /^[@~]\//.test(name)
          ? ['src/', 'app/', ''].map((prefix) => base + prefix + name.slice(2))
          : [];
}

export function resolveProjectFile(
  sources: ReadonlyMap<string, string>,
  from: string,
  specifier: string,
) {
  const candidates = projectPathCandidates(sources, from, specifier);
  for (const candidate of candidates) {
    const path = normalizeSourcePath(candidate);
    if (!path) continue;
    if (sources.has(path)) return path;
    for (const ext of MODULE_EXTENSIONS) {
      if (sources.has(path + ext)) return path + ext;
      if (sources.has(path + '/index' + ext)) return path + '/index' + ext;
    }
  }
}

/** Asset bytes may be held by the host separately from text sources. Preserve their project path across components. */
export function importedAssetPath(
  ctx: Pick<WebReadContext, 'file' | 'resolve' | 'sources'>,
  specifier: string,
): string | undefined {
  const bare = specifier.split(/[?#]/, 1)[0]!;
  if (/^(?:[a-z]+:|\/\/)|[\\\0]/i.test(bare)) return;
  if (!/\.(?:png|jpe?g|webp|gif|avif|bmp|ico|svg)$/i.test(bare)) return;
  const candidate = projectPathCandidates(ctx.sources, ctx.file, bare)[0];
  const file =
    ctx.resolve(specifier) ?? (candidate && normalizeSourcePath(candidate));
  if (file) return '/' + file;
}

export interface RouteComponent {
  file: string;
  entry: string;
}
export interface SourceRoute extends RouteComponent {
  title: string;
  /** Innermost wrapper first, so each receives the already-expanded child screen. */
  layouts: RouteComponent[];
  styles: string[];
}

const ignored =
  /(?:^|\/)(?:node_modules|dist|build|coverage|__tests__|__fixtures__|test|tests|\.next|\.svelte-kit|\.nuxt|\.output|\.git|storybook-static)(?:\/|$)|\.(?:stories|test|spec)\.[^/]+$/;
const tanStackFactory = /\bcreate(?:LazyFile|File|Root)Route(?:WithContext)?\b/;
function isTanStackRouteModule(path: string, text: string) {
  return (
    script.test(path) &&
    text.includes('@tanstack/react-router') &&
    tanStackFactory.test(text)
  );
}

const script = /\.[cm]?[jt]sx?$/;
const defaultComponent = (file: string): RouteComponent => ({
  file,
  entry: 'default',
});
const routerSignal =
  /['"](?:react-router(?:-dom)?|vue-router|@angular\/router)['"]/;

function packageDirectory(sources: ReadonlyMap<string, string>, file: string) {
  let base = directory(file);
  while (base && !sources.has(base + 'package.json'))
    base = directory(base.slice(0, -1));
  return base;
}

function routeTitle(path: string) {
  return (
    '/' +
    path
      .split('/')
      .filter((p) => p && !/^\(.+\)$/.test(p))
      .join('/')
  );
}

function nuxtLayouts(
  file: string,
  base: string,
  prefix: string,
  sources: ReadonlyMap<string, string>,
): RouteComponent[] {
  const layouts: RouteComponent[] = [];
  const text = sources.get(file)!;
  const choice =
    /\bdefinePageMeta\s*\(\s*\{[^}]*?\blayout\s*:\s*(?:['"]([\w-]+)['"]|(false)\b)/.exec(
      text,
    );
  if (!choice?.[2]) {
    const name = choice?.[1] ?? 'default';
    const layout = base + prefix + 'layouts/' + name + '.vue';
    if (sources.has(layout)) layouts.push(defaultComponent(layout));
  }
  const app = base + prefix + 'app.vue';
  if (sources.has(app) && /<nuxt-?page(?:\s|\/?>)/i.test(sources.get(app)!))
    layouts.push(defaultComponent(app));
  return layouts;
}

/** Discover route owners before reading screen templates. A workspace can contain independent apps. */
export async function discoverRoutes(
  sources: ReadonlyMap<string, string>,
  issue: (message: string) => void = () => {},
) {
  // TanStack uses `orders.test.tsx` and `routes/test/…` for real URLs when they
  // export a file route. A .test suffix alone cannot classify a routed module.
  const paths = [...sources.keys()]
    .filter(
      (p) =>
        !ignored.test(p) ||
        (/(?:^|\/)(?:src\/)?routes\//.test(p) &&
          !/(?:^|\/)(?:__tests__|__fixtures__|node_modules|dist|build|coverage|\.[^/]+)(?:\/|$)/.test(
            p,
          ) &&
          isTanStackRouteModule(p, sources.get(p)!)),
    )
    .sort();
  const packages = new Map<string, string[]>();
  for (const path of paths) {
    const base = packageDirectory(sources, path);
    const files = packages.get(base);
    if (files) files.push(path);
    else packages.set(base, [path]);
  }
  const routes: SourceRoute[] = [];
  const standalone = new Set<SourceRoute>();
  let parsedFiles = 0,
    parsedBytes = 0;
  function reserve(file: string) {
    const length = sources.get(file)!.length;
    if (
      length > 768 * 1024 ||
      ++parsedFiles > 512 ||
      (parsedBytes += length) > 12 * 1024 * 1024
    ) {
      issue(file + ': Route discovery size limit reached');
      return false;
    }
    return true;
  }
  for (const [base, files] of packages) {
    const start = routes.length;
    const add = (
      file: string,
      title: string,
      entry = 'default',
      layouts: RouteComponent[] = [],
    ) => routes.push({ file, title, entry, layouts, styles: [] });
    const layouts = new Map<string, string>();
    const angularTemplates = new Set<string>();
    let app: string | undefined,
      mount: string | undefined,
      angular: string | undefined;
    const routingFiles: string[] = [];
    const tanStackFiles: string[] = [];
    const tanStackTrees: string[] = [];
    const entries: string[] = [];
    for (const file of files) {
      const local = file.slice(base.length);
      const content = sources.get(file)!;
      if (/^(?:layout\.[jt]sx?|\+layout\.svelte)$/.test(filename(file)))
        layouts.set(directory(file), file);
      if (/^(?:src\/)?App\.(?:vue|svelte|[jt]sx?)$/i.test(local)) app ??= file;
      if (
        /^(?:(?:src\/)?(?:main|index)|(?:src\/)?pages\/_app)\.[jt]sx?$/.test(
          local,
        )
      ) {
        entries.push(file);
        if (/\b(?:createRoot|ReactDOM|hydrateRoot)\b/.test(content))
          mount ??= file;
      }
      if (file.endsWith('.ts') && content.includes('@angular/core')) {
        if (
          /(?:^|\/)(?:app\.component|app)\.ts$/.test(file) &&
          content.includes('@Component')
        )
          angular ??= file;
        for (const match of content.matchAll(
          /\btemplateUrl\s*:\s*['"]([^'"]+)['"]/g,
        )) {
          const template = resolveProjectFile(
            sources,
            file,
            match[1]!.startsWith('.') ? match[1]! : './' + match[1]!,
          );
          if (template) angularTemplates.add(template);
        }
      }
      if (script.test(file) && content.includes('@tanstack/react-router')) {
        if (/\binterface\s+FileRoutesByPath\b/.test(content))
          tanStackTrees.push(file);
        if (
          /\bcreate(?:LazyFile|File|Root)Route(?:WithContext)?\b/.test(
            content,
          ) &&
          !/(?:^|\/)-[^/]+/.test(local)
        )
          tanStackFiles.push(file);
      }
      const routeFile = /(?:^|[./-])routes?\.[jt]sx?$/.test(local);
      const routerConfig =
        routerSignal.test(content) &&
        /\b(?:Routes|createRouter|createBrowserRouter|createHashRouter|createMemoryRouter|provideRouter|useRoutes|forRoot)\b/.test(
          content,
        );
      if (script.test(file) && (routeFile || routerConfig))
        routingFiles.push(file);
    }
    if (tanStackFiles.length) {
      const { tanStackRoutes } = await import('./tanStackRoutes');
      routes.push(
        ...tanStackRoutes(
          sources,
          tanStackFiles,
          tanStackTrees,
          reserve,
          issue,
        ),
      );
    }
    const hasTanStackScreens = routes.length > start;
    const manifest = sources.get(base + 'package.json') ?? '';
    const fileRouter =
      /"(?:next|nuxt)"\s*:/.test(manifest) ||
      files.some((f) => /(?:^|\/)(?:next|nuxt)\.config\./.test(f));
    const declaredRouter = routingFiles.some((f) =>
      /\b(?:createRouter|createBrowserRouter|createHashRouter|Routes|RouteObject|RoutesRecognized)\b/.test(
        sources.get(f)!,
      ),
    );
    for (const file of files) {
      const local = file.slice(base.length);
      const next = /^((?:src\/)?app\/)((?:[^/]+\/)*)page\.[jt]sx?$/.exec(local);
      const svelte = /^((?:src\/)?routes\/)((?:[^/]+\/)*)\+page\.svelte$/.exec(
        local,
      );
      const pages = /^((?:src\/|app\/)?)pages\/(.+)\.(vue|[jt]sx?)$/.exec(
        local,
      );
      if (next || svelte) {
        const match = (next ?? svelte)!;
        if (
          next &&
          match[2]!
            .split('/')
            .some((part) => part.startsWith('_') || part.startsWith('@'))
        )
          continue;
        const chain: RouteComponent[] = [];
        let dir = directory(file);
        const root = base + match[1]!;
        while (dir.startsWith(root)) {
          const layout = layouts.get(dir);
          if (layout) chain.push(defaultComponent(layout));
          if (dir === root) break;
          dir = directory(dir.slice(0, -1));
        }
        add(file, routeTitle(match[2]!), 'default', chain);
      } else if (
        pages &&
        (fileRouter || (!declaredRouter && !hasTanStackScreens))
      ) {
        const path = pages[2]!;
        if (
          pages[3] !== 'vue' &&
          (/^(?:api(?:\/|$)|_|404$|500$)/.test(path) || path.endsWith('.d'))
        )
          continue;
        const title = routeTitle(path.replace(/(?:^|\/)index$/, ''));
        const appWrapper = entries.find((p) =>
          /(?:^|\/)pages\/_app\.[jt]sx?$/.test(p),
        );
        const wrappers =
          pages[3] === 'vue'
            ? nuxtLayouts(file, base, pages[1]!, sources)
            : appWrapper
              ? [{ file: appWrapper, entry: '<next-app>' }]
              : [];
        add(file, title, 'default', wrappers);
      }
    }
    if (routes.length === start) {
      const declared = new Map<string, SourceRoute>();
      for (const file of routingFiles) {
        if (!reserve(file)) break;
        const { declaredRoutes } = await import('./routerDeclarations');
        try {
          for (const route of declaredRoutes(sources, file, issue))
            declared.set(route.title, route);
        } catch {
          issue(file + ': Route declarations could not be read');
        }
      }
      const shell = angular ?? (app?.endsWith('.vue') ? app : undefined);
      const external =
        shell && /\btemplateUrl\s*:\s*['"]([^'"]+)/.exec(sources.get(shell)!);
      const externalFile =
        shell &&
        external &&
        resolveProjectFile(
          sources,
          shell,
          external[1]!.startsWith('.') ? external[1]! : './' + external[1]!,
        );
      const hasOutlet =
        shell &&
        /<(?:router-outlet|router-?view)\b/i.test(
          sources.get(shell)! +
            (externalFile ? (sources.get(externalFile) ?? '') : ''),
        );
      for (const route of declared.values()) {
        if (hasOutlet && route.file !== shell)
          route.layouts.push(defaultComponent(shell));
        routes.push(route);
      }
      const main = angular ?? mount ?? app;
      if (!declared.size && main) {
        let entry = main === mount ? '<entry>' : 'default';
        if (
          main === app &&
          main !== mount &&
          script.test(main) &&
          !/\bexport\s+default\b/.test(sources.get(main)!) &&
          reserve(main)
        ) {
          const { componentExports } = await import('./routerDeclarations');
          try {
            const exports = componentExports(sources.get(main)!, main);
            entry = exports.includes('App') ? 'App' : (exports[0] ?? entry);
          } catch {
            issue(main + ': App component export could not be read');
          }
        }
        add(main, '/', entry);
      }
      for (const file of files) {
        const local = file.slice(base.length);
        if (
          !/\.html?$/i.test(file) ||
          /\.component\.html$/i.test(file) ||
          angularTemplates.has(file)
        )
          continue;
        if (
          /(?:^|\/)(?:api|fixtures|migrations|server|vendor|emails?)(?:\/|$)/.test(
            local,
          )
        )
          continue;
        if ((main || declared.size) && /(?:^|\/)index\.html?$/.test(file))
          continue;
        add(file, local);
        standalone.add(routes[routes.length - 1]!);
      }
      if (routes.length === start) {
        const looseStart = routes.length;
        for (const file of files) {
          const local = file.slice(base.length);
          if (/(?:^|\/)(?:api|server|vendor|fixtures)(?:\/|$)/.test(local))
            continue;
          if (
            /\.(?:svelte|vue)$/.test(file) ||
            (file.endsWith('.ts') && /@Component\s*\(/.test(sources.get(file)!))
          )
            add(file, filename(file));
          else if (
            /\.[jt]sx?$/.test(file) &&
            /<[A-Za-z][\w.-]*[\s/>]|<>/.test(sources.get(file)!)
          ) {
            if (!reserve(file)) break;
            const { componentExports } = await import('./routerDeclarations');
            try {
              for (const entry of componentExports(sources.get(file)!, file))
                add(file, entry === 'default' ? filename(file) : entry, entry);
            } catch {
              issue(file + ': Component exports could not be read');
            }
          }
        }
        for (const route of routes.slice(looseStart)) standalone.add(route);
      }
    }
    const globalStyles = new Set<string>();
    for (const file of entries) {
      for (const match of (sources.get(file) ?? '').matchAll(
        /^\s*import\s*['"]([^'"]+\.css)['"]/gm,
      )) {
        const css = resolveProjectFile(sources, file, match[1]!);
        if (css) globalStyles.add(css);
      }
    }
    const angularJson = sources.get(base + 'angular.json');
    if (angularJson) {
      try {
        const config = JSON.parse(angularJson);
        for (const project of Object.values(config.projects ?? {}) as {
          architect?: { build?: { options?: { styles?: unknown[] } } };
        }[]) {
          const styles = project?.architect?.build?.options?.styles;
          if (Array.isArray(styles))
            for (const item of styles) {
              const path =
                typeof item === 'string'
                  ? item
                  : item &&
                      typeof item === 'object' &&
                      'input' in item &&
                      typeof item.input === 'string'
                    ? item.input
                    : undefined;
              if (path && sources.has(base + path))
                globalStyles.add(base + path);
            }
        }
      } catch {
        /* Component-owned styles remain available. */
      }
    }
    for (const route of routes.slice(start)) route.styles.push(...globalStyles);
  }
  return [...routes.filter((route) => !standalone.has(route)), ...standalone];
}

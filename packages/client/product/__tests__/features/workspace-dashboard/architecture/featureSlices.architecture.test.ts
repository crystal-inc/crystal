import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, expectTypeOf, it } from 'vitest';
import * as dashboard from '@/features/workspace-dashboard';
import type { WorkspaceActionSurface } from '@/features/workspace-dashboard';

const DASHBOARD_SRC = fileURLToPath(
  new URL('../../../../src/features/workspace-dashboard/', import.meta.url),
);
const DASHBOARD_TESTS = new URL('../', import.meta.url);
const DASHBOARD_TESTS_PATH = fileURLToPath(DASHBOARD_TESTS);
const WEB_IMPORT_SRC = fileURLToPath(
  new URL('../../../../src/features/web-import/', import.meta.url),
);
const EXPECTED_PUBLIC_EXPORTS = [
  'CollectionEmpty',
  'CollectionError',
  'CollectionLoading',
  'CollectionPage',
  'CollectionViewToggle',
  'DashboardBarActions',
  'DashboardPage',
  'RecentsPage',
  'ProjectPage',
  'WorkspaceActionsMenu',
  'WorkspaceAppShell',
  'WorkspaceCard',
  'WorkspaceGrid',
  'WorkspaceTopBar',
  'useCollectionViewMode',
  'useHomePreparation',
] as const;
const ALLOWED_DEPENDENCIES = {
  // The dashboard is the one screen composing every collection, so it is the
  // only slice allowed to reach across into them.
  dashboard: [
    'personal',
    'projects',
    'shared',
    'shell',
    'workspace-collection',
  ],
  drafts: ['personal'],
  personal: ['shared', 'workspace-collection'],
  'resource-transfer': ['shared'],
  'shared-with-me': ['personal'],
  trash: [],
  projects: [
    'shared',
    'workspace-actions',
    'workspace-collection',
    'resource-transfer',
  ],
  shared: [],
  // The sidebar is the navigation between projects, so it also carries the
  // way to make one: the create-project dialog lives with its feature.
  shell: ['projects', 'shared'],
  'workspace-actions': ['shared', 'resource-transfer'],
  'workspace-collection': ['shared', 'shell', 'workspace-actions'],
} as const;
const EXPECTED_SOURCE_DIRECTORIES = [
  'dashboard',
  'drafts',
  'personal',
  'projects',
  'resource-transfer',
  'shared',
  'shared-with-me',
  'shell',
  'trash',
  'workspace-actions',
  'workspace-collection',
] as const;
const EXPECTED_TEST_DIRECTORIES = [
  'architecture',
  'dashboard',
  'personal',
  'projects',
  'shell',
  'workspace-actions',
  'workspace-collection',
] as const;

type DashboardSlice = keyof typeof ALLOWED_DEPENDENCIES;

interface DashboardSource {
  readonly sourceFile: string;
  readonly specifiers: readonly string[];
}

interface InternalDependencyEdge {
  readonly sourceFile: string;
  readonly fromSlice: DashboardSlice;
  readonly toSlice: DashboardSlice;
}

interface InternalRootBarrelImport {
  readonly sourceFile: string;
  readonly specifier: string;
}

interface DashboardDependencyGraph {
  readonly edges: readonly InternalDependencyEdge[];
  readonly internalRootBarrelImports: readonly InternalRootBarrelImport[];
}

function typeScriptSources(directory: string): readonly string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return typeScriptSources(path);
    return /\.[cm]?[jt]sx?$/.test(entry) ? [path] : [];
  });
}

function directDirectories(directory: string): readonly string[] {
  return readdirSync(directory)
    .filter((entry) => statSync(join(directory, entry)).isDirectory())
    .sort();
}

function assertAllowedDirectories(
  actual: readonly string[],
  expected: readonly string[],
): void {
  expect([...actual].sort()).toEqual([...expected].sort());
}

function importSpecifiers(
  source: string,
  sourceFileName: string,
): readonly string[] {
  const sourceFile = ts.createSourceFile(
    sourceFileName,
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const specifiers: string[] = [];

  function stringValue(node: ts.Expression): string | undefined {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      return node.text;
    }
    return undefined;
  }

  function visit(node: ts.Node): void {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier
    ) {
      const specifier = stringValue(node.moduleSpecifier);
      if (specifier !== undefined) specifiers.push(specifier);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      specifiers.push(node.argument.literal.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      const argument = node.arguments[0];
      if (argument) {
        const specifier = stringValue(argument);
        if (specifier !== undefined) specifiers.push(specifier);
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return specifiers;
}

function isDashboardSlice(value: string): value is DashboardSlice {
  return value in ALLOWED_DEPENDENCIES;
}

function pathWithinDashboard(path: string): string | undefined {
  const fromDashboardRoot = relative(DASHBOARD_SRC, path);
  if (
    fromDashboardRoot === '' ||
    isAbsolute(fromDashboardRoot) ||
    fromDashboardRoot === '..' ||
    fromDashboardRoot.startsWith('../') ||
    fromDashboardRoot.startsWith('..\\')
  ) {
    return undefined;
  }
  return fromDashboardRoot;
}

function topLevelSegment(path: string): string {
  return path.split(/[\\/]/, 1)[0] ?? '';
}

function isDashboardRootEntrypoint(path: string): boolean {
  const target = resolve(path);
  return (
    target === resolve(DASHBOARD_SRC) ||
    target === resolve(DASHBOARD_SRC, 'index') ||
    target === resolve(DASHBOARD_SRC, 'index.ts')
  );
}

function dashboardDependencyGraph(
  sources: readonly DashboardSource[],
): DashboardDependencyGraph {
  const edges: InternalDependencyEdge[] = [];
  const internalRootBarrelImports: InternalRootBarrelImport[] = [];
  const publicIndex = join(DASHBOARD_SRC, 'index.ts');
  const aliasRoot = '@/features/workspace-dashboard';

  for (const { sourceFile, specifiers } of sources) {
    if (resolve(sourceFile) === resolve(publicIndex)) continue;

    const sourcePath = pathWithinDashboard(sourceFile);
    if (sourcePath === undefined) {
      throw new Error(
        `Dashboard graph source is outside a feature slice: ${sourceFile}`,
      );
    }

    const fromSliceName = topLevelSegment(sourcePath);
    if (!isDashboardSlice(fromSliceName)) {
      throw new Error(
        `Unknown dashboard source slice "${fromSliceName}" in ${relative(
          DASHBOARD_SRC,
          sourceFile,
        )}`,
      );
    }

    for (const specifier of specifiers) {
      let target: string;

      if (specifier === aliasRoot) {
        target = DASHBOARD_SRC;
      } else if (specifier.startsWith(`${aliasRoot}/`)) {
        target = resolve(
          DASHBOARD_SRC,
          `.${specifier.slice(aliasRoot.length)}`,
        );
      } else if (specifier.startsWith('.')) {
        target = resolve(dirname(sourceFile), specifier);
      } else {
        continue;
      }

      if (isDashboardRootEntrypoint(target)) {
        internalRootBarrelImports.push({ sourceFile, specifier });
        continue;
      }

      const targetPath = pathWithinDashboard(target);
      if (targetPath === undefined) continue;
      const toSliceName = topLevelSegment(targetPath);

      if (!isDashboardSlice(toSliceName)) {
        throw new Error(
          `Unknown dashboard dependency "${toSliceName}" in ${relative(
            DASHBOARD_SRC,
            sourceFile,
          )}: ${specifier}`,
        );
      }
      if (fromSliceName === toSliceName) continue;

      edges.push({
        sourceFile,
        fromSlice: fromSliceName,
        toSlice: toSliceName,
      });
    }
  }

  return { edges, internalRootBarrelImports };
}

function assertAllowedDependencies(
  edges: readonly InternalDependencyEdge[],
): void {
  for (const edge of edges) {
    const allowed: readonly DashboardSlice[] =
      ALLOWED_DEPENDENCIES[edge.fromSlice];
    if (!allowed.includes(edge.toSlice)) {
      throw new Error(
        `Forbidden dashboard dependency in ${relative(DASHBOARD_SRC, edge.sourceFile)}: ${
          edge.fromSlice
        } -> ${edge.toSlice}`,
      );
    }
  }
}

function assertAcyclicDependencies(
  edges: readonly InternalDependencyEdge[],
): void {
  const dependencies = new Map<DashboardSlice, Set<DashboardSlice>>();
  for (const edge of edges) {
    const targets =
      dependencies.get(edge.fromSlice) ?? new Set<DashboardSlice>();
    targets.add(edge.toSlice);
    dependencies.set(edge.fromSlice, targets);
  }

  const visiting = new Set<DashboardSlice>();
  const visited = new Set<DashboardSlice>();
  const path: DashboardSlice[] = [];

  function visit(slice: DashboardSlice): void {
    if (visited.has(slice)) return;
    if (visiting.has(slice)) {
      const cycleStart = path.indexOf(slice);
      const cycle = [...path.slice(cycleStart), slice];
      throw new Error(`Dashboard dependency cycle: ${cycle.join(' -> ')}`);
    }

    visiting.add(slice);
    path.push(slice);
    for (const dependency of dependencies.get(slice) ?? []) {
      visit(dependency);
    }
    path.pop();
    visiting.delete(slice);
    visited.add(slice);
  }

  for (const slice of Object.keys(ALLOWED_DEPENDENCIES) as DashboardSlice[]) {
    visit(slice);
  }
}

function assertNoInternalRootBarrelImports(
  imports: readonly InternalRootBarrelImport[],
): void {
  if (imports.length === 0) return;
  const entry = imports[0];
  if (!entry) return;
  throw new Error(
    `Internal dashboard root-barrel import in ${relative(
      DASHBOARD_SRC,
      entry.sourceFile,
    )}: ${entry.specifier}`,
  );
}

function dashboardSource(sourceFile: string, source: string): DashboardSource {
  return { sourceFile, specifiers: importSpecifiers(source, sourceFile) };
}

function isDashboardWebImportDeepPath(
  sourceFile: string,
  specifier: string,
): boolean {
  if (specifier.startsWith('@/features/web-import/')) return true;
  if (!specifier.startsWith('.')) return false;

  const resolved = resolve(dirname(sourceFile), specifier);
  const fromWebImportRoot = relative(WEB_IMPORT_SRC, resolved);
  return fromWebImportRoot !== '' && !fromWebImportRoot.startsWith('..');
}

describe('dashboard dependency graph verifier', () => {
  it('finds static, re-exported, type and dynamic imports in TypeScript', () => {
    const specifiers = importSpecifiers(
      [
        "import { Button } from './static';",
        "export { Button } from './re-export';",
        "import './side-effect';",
        "import type { T } from './type';",
        "type U = import('./import-type-node').U;",
        "const dynamic = import('./dynamic');",
        "const commented = import(/* chunk */ './commented');",
        'const template = import(`./template`);',
        "// import('./not-a-dependency')",
        'const text = "import(\'./string\')";',
        "/* export { Button } from './block-comment'; */",
        'const value = <string>input;',
        "const afterAssertion = import('./after-type-assertion');",
      ].join('\n'),
      'imports.ts',
    );
    expect(specifiers).toEqual([
      './static',
      './re-export',
      './side-effect',
      './type',
      './import-type-node',
      './dynamic',
      './commented',
      './template',
      './after-type-assertion',
    ]);
  });

  it('normalizes relative, alias and traversal edges without accepting internal bypasses', () => {
    const cases = [
      [
        'workspace-actions/Relative.ts',
        '../workspace-collection/collection-page',
        'workspace-actions -> workspace-collection',
      ],
      [
        'workspace-actions/Alias.ts',
        '@/features/workspace-dashboard/workspace-collection/collection-page',
        'workspace-actions -> workspace-collection',
      ],
      [
        'projects/RepeatedSeparator.ts',
        '@/features/workspace-dashboard//dashboard/DashboardPage',
        'projects -> dashboard',
      ],
      [
        'projects/Traversal.ts',
        '@/features/workspace-dashboard/projects/../dashboard/DashboardPage',
        'projects -> dashboard',
      ],
    ] as const;
    const rootImports = [
      ['dashboard/Root.ts', '@/features/workspace-dashboard'],
      [
        'dashboard/RepeatedSeparatorRoot.ts',
        '@/features/workspace-dashboard//index',
      ],
      [
        'dashboard/TraversalRoot.ts',
        '@/features/workspace-dashboard/dashboard/../index',
      ],
    ] as const;
    const source = (path: string, specifier: string) =>
      dashboardSource(join(DASHBOARD_SRC, path), `import '${specifier}';`);
    const graph = dashboardDependencyGraph([
      ...cases.map(([path, specifier]) => source(path, specifier)),
      ...rootImports.map(([path, specifier]) => source(path, specifier)),
      source(
        'dashboard/External.ts',
        '@/features/workspace-dashboard/unknown/../../workspace-catalog',
      ),
    ]);
    expect(graph.edges).toHaveLength(cases.length);
    for (const [path, , edge] of cases) {
      const sourceFile = join(DASHBOARD_SRC, path);
      expect(() =>
        assertAllowedDependencies(
          graph.edges.filter(
            (candidate) => candidate.sourceFile === sourceFile,
          ),
        ),
      ).toThrow(`Forbidden dashboard dependency in ${path}: ${edge}`);
    }
    expect(graph.internalRootBarrelImports).toEqual(
      rootImports.map(([path, specifier]) => ({
        sourceFile: join(DASHBOARD_SRC, path),
        specifier,
      })),
    );
    expect(() =>
      assertNoInternalRootBarrelImports(graph.internalRootBarrelImports),
    ).toThrow(
      'Internal dashboard root-barrel import in dashboard/Root.ts: @/features/workspace-dashboard',
    );
    expect(() =>
      dashboardDependencyGraph([
        source(
          'dashboard/Unknown.ts',
          '@/features/workspace-dashboard/dashboard/../unknown/Page',
        ),
      ]),
    ).toThrow('Unknown dashboard dependency "unknown" in dashboard/Unknown.ts');
  });

  it('reports the dependency cycle path', () => {
    const graph = dashboardDependencyGraph([
      dashboardSource(
        join(DASHBOARD_SRC, 'shell', 'Shell.ts'),
        "import '../dashboard/DashboardPage';",
      ),
      dashboardSource(
        join(DASHBOARD_SRC, 'dashboard', 'Dashboard.ts'),
        "import '../shell/WorkspaceAppShell';",
      ),
    ]);
    expect(() => assertAcyclicDependencies(graph.edges)).toThrow(
      /shell -> dashboard -> shell|dashboard -> shell -> dashboard/,
    );
  });

  it('allows the web-import entrypoint while identifying alias and relative deep imports', () => {
    const sourceFile = join(DASHBOARD_SRC, 'dashboard', 'DashboardPage.ts');
    const relativeRoot = relative(dirname(sourceFile), WEB_IMPORT_SRC);
    const deepImports = [
      '@/features/web-import/ui/ImportFromWebButton',
      `${relativeRoot}/ui/ImportFromWebButton`,
    ];
    expect(
      [
        '@/features/web-import',
        relativeRoot,
        '../workspace-collection/collection-page',
        ...deepImports,
      ].filter((specifier) =>
        isDashboardWebImportDeepPath(sourceFile, specifier),
      ),
    ).toEqual(deepImports);
  });
});

describe('workspace dashboard feature-slice architecture', () => {
  it('contains exactly the approved source and test feature directories', () => {
    const sourceDirectories = directDirectories(DASHBOARD_SRC);
    assertAllowedDirectories(sourceDirectories, EXPECTED_SOURCE_DIRECTORIES);
    assertAllowedDirectories(
      directDirectories(DASHBOARD_TESTS_PATH),
      EXPECTED_TEST_DIRECTORIES,
    );
    expect(() =>
      assertAllowedDirectories(
        [...sourceDirectories, 'pages'],
        EXPECTED_SOURCE_DIRECTORIES,
      ),
    ).toThrowError();
  });

  it('checks one production graph for dependency direction, cycles and public entrypoints', () => {
    const sources = typeScriptSources(DASHBOARD_SRC).map((sourceFile) =>
      dashboardSource(sourceFile, readFileSync(sourceFile, 'utf8')),
    );
    const graph = dashboardDependencyGraph(sources);

    assertAllowedDependencies(graph.edges);
    assertAcyclicDependencies(graph.edges);
    assertNoInternalRootBarrelImports(graph.internalRootBarrelImports);
    expect(
      sources.flatMap(({ sourceFile, specifiers }) =>
        specifiers
          .filter((specifier) =>
            isDashboardWebImportDeepPath(sourceFile, specifier),
          )
          .map(
            (specifier) =>
              `${relative(DASHBOARD_SRC, sourceFile)} -> ${specifier}`,
          ),
      ),
    ).toEqual([]);
  });

  it('exports the complete dashboard public API', () => {
    expectTypeOf<
      Extract<WorkspaceActionSurface, { kind: 'recent' }>
    >().toEqualTypeOf<{ kind: 'recent' }>();
    expect(Object.keys(dashboard).sort()).toEqual(
      [...EXPECTED_PUBLIC_EXPORTS].sort(),
    );
  });
});

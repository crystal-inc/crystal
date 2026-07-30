import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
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
  'AgentPage',
  'AiHistoryPanel',
  'CollectionEmpty',
  'CollectionError',
  'CollectionLoading',
  'CollectionPage',
  'DraftsPage',
  'ProjectCard',
  'ProjectGrid',
  'ProjectPage',
  'ProjectsPage',
  'RecentPage',
  'WorkspaceActionsMenu',
  'WorkspaceAppShell',
  'WorkspaceCard',
  'WorkspaceGrid',
  'WorkspaceSidebar',
  'WorkspaceTopBar',
] as const;
const ALLOWED_DEPENDENCIES = {
  agent: ['shell'],
  'ai-history': [],
  drafts: ['workspace-actions', 'workspace-collection'],
  projects: ['workspace-actions', 'workspace-collection'],
  recent: ['workspace-actions', 'workspace-collection'],
  shell: ['ai-history'],
  'workspace-actions': [],
  'workspace-collection': ['shell', 'workspace-actions'],
} as const;
const EXPECTED_SOURCE_DIRECTORIES = [
  'agent',
  'ai-history',
  'drafts',
  'projects',
  'recent',
  'shell',
  'workspace-actions',
  'workspace-collection',
] as const;
const EXPECTED_TEST_DIRECTORIES = [
  'agent',
  'ai-history',
  'architecture',
  'drafts',
  'projects',
  'recent',
  'shell',
  'workspace-actions',
  'workspace-collection',
] as const;

type DashboardSlice = keyof typeof ALLOWED_DEPENDENCIES;

interface DashboardSource {
  readonly sourceFile: string;
  readonly source: string;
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

  for (const { sourceFile, source } of sources) {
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

    for (const specifier of importSpecifiers(source, sourceFile)) {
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

function productionDashboardGraph(): DashboardDependencyGraph {
  return dashboardDependencyGraph(
    typeScriptSources(DASHBOARD_SRC).map((sourceFile) => ({
      sourceFile,
      source: readFileSync(sourceFile, 'utf8'),
    })),
  );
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

describe('import specifier extraction', () => {
  it.each([
    {
      name: 'static import',
      sourceFileName: 'static-import.ts',
      source: "import { Button } from '@/features/web-import/ui/Button';",
      expected: ['@/features/web-import/ui/Button'],
    },
    {
      name: 'export-from',
      sourceFileName: 'export-from.mts',
      source: "export { Button } from '../../web-import/ui/Button';",
      expected: ['../../web-import/ui/Button'],
    },
    {
      name: 'side-effect import',
      sourceFileName: 'side-effect.cts',
      source: "import '@/features/web-import/setup';",
      expected: ['@/features/web-import/setup'],
    },
    {
      name: 'import type declaration',
      sourceFileName: 'import-type.ts',
      source:
        "import type { ButtonProps } from '@/features/web-import/ui/Button';",
      expected: ['@/features/web-import/ui/Button'],
    },
    {
      name: 'import type node',
      sourceFileName: 'import-type-node.ts',
      source: "type Button = import('@/features/web-import/ui/Button').Button;",
      expected: ['@/features/web-import/ui/Button'],
    },
    {
      name: 'statically known dynamic single-quote import',
      sourceFileName: 'dynamic-import.ts',
      source: "const button = import('@/features/web-import/ui/Button');",
      expected: ['@/features/web-import/ui/Button'],
    },
    {
      name: 'commented dynamic import',
      sourceFileName: 'commented-dynamic-import.ts',
      source:
        "const button = import(/* webpackChunkName: 'button' */ '@/features/web-import/ui/Button');",
      expected: ['@/features/web-import/ui/Button'],
    },
    {
      name: 'no-substitution template literal dynamic import',
      sourceFileName: 'template-dynamic-import.ts',
      source: 'const button = import(`@/features/web-import/ui/Button`);',
      expected: ['@/features/web-import/ui/Button'],
    },
    {
      name: 'import-like text in comments and ordinary strings',
      sourceFileName: 'import-like-text.tsx',
      source: [
        "// import('@/features/web-import/ui/Comment')",
        'const text = "import(\'@/features/web-import/ui/String\')";',
        "/* export { Button } from '@/features/web-import/ui/BlockComment'; */",
      ].join('\n'),
      expected: [],
    },
    {
      name: 'import after valid TypeScript-only syntax',
      sourceFileName: 'type-assertion.ts',
      source: [
        'const value = <string>input;',
        "const button = import('@/features/web-import/ui/Button');",
      ].join('\n'),
      expected: ['@/features/web-import/ui/Button'],
    },
  ])(
    'extracts $name without syntax false positives',
    ({ source, sourceFileName, expected }) => {
      expect(importSpecifiers(source, sourceFileName)).toEqual(expected);
    },
  );
});

describe('dashboard web-import path classification', () => {
  const sourceFile = join(DASHBOARD_SRC, 'recent', 'ArchitectureFixture.ts');

  it.each([
    {
      name: 'alias public entrypoint',
      specifier: '@/features/web-import',
      expected: false,
    },
    {
      name: 'alias deep path',
      specifier: '@/features/web-import/ui/ImportFromWebButton',
      expected: true,
    },
    {
      name: 'relative public entrypoint',
      specifier: relative(dirname(sourceFile), WEB_IMPORT_SRC),
      expected: false,
    },
    {
      name: 'relative deep path',
      specifier: relative(
        dirname(sourceFile),
        join(WEB_IMPORT_SRC, 'ui', 'ImportFromWebButton'),
      ),
      expected: true,
    },
    {
      name: 'unrelated relative path',
      specifier: relative(
        dirname(sourceFile),
        join(DASHBOARD_SRC, 'workspace-collection', 'CollectionPage'),
      ),
      expected: false,
    },
  ])('classifies $name', ({ specifier, expected }) => {
    expect(isDashboardWebImportDeepPath(sourceFile, specifier)).toBe(expected);
  });
});

describe('dashboard dependency graph helpers', () => {
  it('rejects a workspace-actions to workspace-collection reverse edge with provenance', () => {
    const sourceFile = join(
      DASHBOARD_SRC,
      'workspace-actions',
      'ReverseFixture.ts',
    );
    const graph = dashboardDependencyGraph([
      {
        sourceFile,
        source: "import '../workspace-collection/CollectionPage';",
      },
    ]);

    expect(() => assertAllowedDependencies(graph.edges)).toThrowError(
      /workspace-actions\/ReverseFixture\.ts.*workspace-actions -> workspace-collection/,
    );
  });

  it('rejects an aliased reverse edge with source-file provenance', () => {
    const sourceFile = join(
      DASHBOARD_SRC,
      'workspace-actions',
      'AliasReverseFixture.ts',
    );
    const graph = dashboardDependencyGraph([
      {
        sourceFile,
        source:
          "import '@/features/workspace-dashboard/workspace-collection/CollectionPage';",
      },
    ]);

    expect(() => assertAllowedDependencies(graph.edges)).toThrowError(
      /workspace-actions\/AliasReverseFixture\.ts.*workspace-actions -> workspace-collection/,
    );
  });

  it('normalizes repeated alias separators to a forbidden edge with provenance', () => {
    const sourceFile = join(
      DASHBOARD_SRC,
      'recent',
      'RepeatedSeparatorFixture.ts',
    );
    const graph = dashboardDependencyGraph([
      {
        sourceFile,
        source: "import '@/features/workspace-dashboard//drafts/DraftsPage';",
      },
    ]);

    expect(() => assertAllowedDependencies(graph.edges)).toThrowError(
      /recent\/RepeatedSeparatorFixture\.ts.*recent -> drafts/,
    );
  });

  it('normalizes repeated alias separators to the dashboard root barrel', () => {
    const sourceFile = join(
      DASHBOARD_SRC,
      'recent',
      'RepeatedSeparatorRootFixture.ts',
    );
    const graph = dashboardDependencyGraph([
      {
        sourceFile,
        source:
          "import type { WorkspaceActionSurface } from '@/features/workspace-dashboard//index';",
      },
    ]);

    expect(() =>
      assertNoInternalRootBarrelImports(graph.internalRootBarrelImports),
    ).toThrowError(
      /recent\/RepeatedSeparatorRootFixture\.ts.*workspace-dashboard\/\/index/,
    );
  });

  it('normalizes traversal in aliased cross-route dependencies with provenance', () => {
    const sourceFile = join(DASHBOARD_SRC, 'recent', 'TraversalFixture.ts');
    const graph = dashboardDependencyGraph([
      {
        sourceFile,
        source:
          "import '@/features/workspace-dashboard/recent/../drafts/DraftsPage';",
      },
    ]);

    expect(() => assertAllowedDependencies(graph.edges)).toThrowError(
      /recent\/TraversalFixture\.ts.*recent -> drafts/,
    );
  });

  it('normalizes traversal aliases to the dashboard root barrel', () => {
    const sourceFile = join(DASHBOARD_SRC, 'recent', 'TraversalRootFixture.ts');
    const graph = dashboardDependencyGraph([
      {
        sourceFile,
        source:
          "import type { WorkspaceActionSurface } from '@/features/workspace-dashboard/recent/../index';",
      },
    ]);

    expect(() =>
      assertNoInternalRootBarrelImports(graph.internalRootBarrelImports),
    ).toThrowError(
      /recent\/TraversalRootFixture\.ts.*workspace-dashboard\/recent\/\.\.\/index/,
    );
  });

  it('treats normalized aliases that escape the dashboard as external', () => {
    const sourceFile = join(
      DASHBOARD_SRC,
      'recent',
      'ExternalTraversalFixture.ts',
    );
    const graph = dashboardDependencyGraph([
      {
        sourceFile,
        source:
          "import '@/features/workspace-dashboard/unknown/../../workspace-catalog';",
      },
    ]);

    expect(graph).toEqual({ edges: [], internalRootBarrelImports: [] });
  });

  it('rejects normalized aliases that remain in an unknown internal segment', () => {
    const sourceFile = join(
      DASHBOARD_SRC,
      'recent',
      'UnknownTraversalFixture.ts',
    );

    expect(() =>
      dashboardDependencyGraph([
        {
          sourceFile,
          source:
            "import '@/features/workspace-dashboard/recent/../unknown/Page';",
        },
      ]),
    ).toThrowError(
      /Unknown dashboard dependency "unknown" in recent\/UnknownTraversalFixture\.ts/,
    );
  });

  it('rejects a shell and ai-history cycle with the cycle path', () => {
    const graph = dashboardDependencyGraph([
      {
        sourceFile: join(DASHBOARD_SRC, 'shell', 'ShellFixture.ts'),
        source: "import '../ai-history/AiHistoryPanel';",
      },
      {
        sourceFile: join(DASHBOARD_SRC, 'ai-history', 'HistoryFixture.ts'),
        source: "import '../shell/WorkspaceAppShell';",
      },
    ]);

    expect(() => assertAcyclicDependencies(graph.edges)).toThrowError(
      /shell -> ai-history -> shell|ai-history -> shell -> ai-history/,
    );
  });

  it('rejects route-slice to route-slice dependencies', () => {
    const sourceFile = join(DASHBOARD_SRC, 'recent', 'RecentFixture.ts');
    const graph = dashboardDependencyGraph([
      {
        sourceFile,
        source: "import '../drafts/DraftsPage';",
      },
    ]);

    expect(() => assertAllowedDependencies(graph.edges)).toThrowError(
      /recent\/RecentFixture\.ts.*recent -> drafts/,
    );
  });

  it('rejects production-internal imports from the dashboard root barrel', () => {
    const sourceFile = join(DASHBOARD_SRC, 'recent', 'RootBarrelFixture.ts');
    const graph = dashboardDependencyGraph([
      {
        sourceFile,
        source:
          "import type { WorkspaceActionSurface } from '@/features/workspace-dashboard';",
      },
    ]);

    expect(() =>
      assertNoInternalRootBarrelImports(graph.internalRootBarrelImports),
    ).toThrowError(
      /recent\/RootBarrelFixture\.ts.*@\/features\/workspace-dashboard/,
    );
  });

  it('rejects an unexpected generic directory through the exact-directory helper', () => {
    assertAllowedDirectories(
      EXPECTED_SOURCE_DIRECTORIES,
      EXPECTED_SOURCE_DIRECTORIES,
    );

    expect(() =>
      assertAllowedDirectories(
        [...EXPECTED_SOURCE_DIRECTORIES, 'pages'],
        EXPECTED_SOURCE_DIRECTORIES,
      ),
    ).toThrowError();
  });
});

describe('workspace dashboard feature-slice architecture', () => {
  it('keeps static AI history independent from the workspace catalog', () => {
    const aiHistoryDirectory = join(DASHBOARD_SRC, 'ai-history');
    const sources = typeScriptSources(aiHistoryDirectory).map((sourceFile) => ({
      sourceFile,
      source: readFileSync(sourceFile, 'utf8'),
    }));
    const catalogImports = sources.flatMap(({ sourceFile, source }) =>
      importSpecifiers(source, sourceFile)
        .filter((specifier) =>
          specifier.split('/').includes('workspace-catalog'),
        )
        .map((specifier) => ({ sourceFile, specifier })),
    );
    const catalogHookReferences = sources.flatMap(
      ({ sourceFile, source }) =>
        [...source.matchAll(/\b(useCurrentTeam|useProjects)\b/g)].map(
          ([hook]) => ({ sourceFile, hook }),
        ),
    );

    expect(catalogImports).toEqual([]);
    expect(catalogHookReferences).toEqual([]);
  });

  it('contains exactly the approved source and test feature directories', () => {
    assertAllowedDirectories(
      directDirectories(DASHBOARD_SRC),
      EXPECTED_SOURCE_DIRECTORIES,
    );
    assertAllowedDirectories(
      directDirectories(DASHBOARD_TESTS_PATH),
      EXPECTED_TEST_DIRECTORIES,
    );
  });

  it('keeps the production dependency graph one-way and cycle-free', () => {
    const graph = productionDashboardGraph();

    assertAllowedDependencies(graph.edges);
    assertAcyclicDependencies(graph.edges);
  });

  it('has no production-internal dashboard root-barrel imports', () => {
    const { internalRootBarrelImports } = productionDashboardGraph();

    assertNoInternalRootBarrelImports(internalRootBarrelImports);
    expect(internalRootBarrelImports).toEqual([]);
  });

  it('owns route entrypoints in their feature slices', () => {
    expect(directDirectories(DASHBOARD_SRC)).not.toContain('pages');
    const testDirectories = directDirectories(DASHBOARD_TESTS_PATH);
    expect(testDirectories).not.toContain('pages');
    expect(testDirectories).not.toContain('collections');
    expect(testDirectories).not.toContain('actions');
    expect(testDirectories).not.toContain('dialogs');
    expect(readdirSync(DASHBOARD_TESTS_PATH)).not.toContain(
      'legacyWorkspacePicker.architecture.test.ts',
    );
  });

  it('preserves the complete dashboard public API throughout the refactor', () => {
    expect(Object.keys(dashboard).sort()).toEqual(
      [...EXPECTED_PUBLIC_EXPORTS].sort(),
    );

    const surface: WorkspaceActionSurface = { kind: 'recent' };
    expect(surface.kind).toBe('recent');
  });

  it('consumes web-import through its public feature entrypoint', () => {
    const deepImports = typeScriptSources(DASHBOARD_SRC).flatMap((path) => {
      const forbiddenSpecifiers = importSpecifiers(
        readFileSync(path, 'utf8'),
        path,
      ).filter((specifier) => isDashboardWebImportDeepPath(path, specifier));
      return forbiddenSpecifiers.map(
        (specifier) => `${relative(DASHBOARD_SRC, path)} -> ${specifier}`,
      );
    });

    expect(deepImports).toEqual([]);
  });

  it('owns organization UI in workspace-actions and project creation in projects', () => {
    const sourceDirectories = directDirectories(DASHBOARD_SRC);
    const testDirectories = directDirectories(DASHBOARD_TESTS_PATH);

    expect(sourceDirectories).not.toContain('actions');
    expect(sourceDirectories).not.toContain('dialogs');
    expect(testDirectories).not.toContain('actions');
    expect(testDirectories).not.toContain('dialogs');
    expect(readdirSync(DASHBOARD_TESTS_PATH)).not.toContain(
      'WorkspaceActions.dom.test.tsx',
    );
  });

  it('keeps Workspace collections in workspace-collection and Project cards in projects', () => {
    expect(directDirectories(DASHBOARD_SRC)).not.toContain('collections');
    expect(directDirectories(DASHBOARD_TESTS_PATH)).not.toContain(
      'collections',
    );
  });
});

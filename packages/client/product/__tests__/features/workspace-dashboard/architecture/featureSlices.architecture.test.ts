import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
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
const WEB_IMPORT_SRC = fileURLToPath(new URL('../../../../src/features/web-import/', import.meta.url));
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

function importSpecifiers(source: string, sourceFileName: string): readonly string[] {
  const sourceFile = ts.createSourceFile(sourceFileName, source, ts.ScriptTarget.Latest, true);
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
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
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

function isDashboardWebImportDeepPath(sourceFile: string, specifier: string): boolean {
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
      source: "import type { ButtonProps } from '@/features/web-import/ui/Button';",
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
      source: "const button = import(`@/features/web-import/ui/Button`);",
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
  ])('extracts $name without syntax false positives', ({ source, sourceFileName, expected }) => {
    expect(importSpecifiers(source, sourceFileName)).toEqual(expected);
  });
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
      specifier: relative(dirname(sourceFile), join(WEB_IMPORT_SRC, 'ui', 'ImportFromWebButton')),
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

describe('workspace dashboard feature-slice architecture', () => {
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
    expect(Object.keys(dashboard).sort()).toEqual([...EXPECTED_PUBLIC_EXPORTS].sort());

    const surface: WorkspaceActionSurface = { kind: 'recent' };
    expect(surface.kind).toBe('recent');
  });

  it('consumes web-import through its public feature entrypoint', () => {
    const deepImports = typeScriptSources(DASHBOARD_SRC).flatMap((path) => {
      const forbiddenSpecifiers = importSpecifiers(readFileSync(path, 'utf8'), path).filter(
        (specifier) => isDashboardWebImportDeepPath(path, specifier),
      );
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
    expect(directDirectories(DASHBOARD_TESTS_PATH)).not.toContain('collections');
  });
});

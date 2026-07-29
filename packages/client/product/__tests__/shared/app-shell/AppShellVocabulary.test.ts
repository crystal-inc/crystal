import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  generate,
  parse,
  type Declaration,
  type StyleSheet,
} from 'css-tree';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const PRODUCT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SOURCE_ROOT = join(PRODUCT_ROOT, 'src');
const TEST_ROOT = join(PRODUCT_ROOT, '__tests__');
const PRODUCT_STYLES_SOURCE = join(SOURCE_ROOT, 'styles/index.css');
const EDITOR_TOP_BAR_SOURCE = join(
  SOURCE_ROOT,
  'features/editor/ui/editor/components/TopBar.tsx',
);
const BAR_HEIGHT_SYMBOL = 'APP_SHELL_BAR_HEIGHT';
type BarHeightProperty =
  | 'height'
  | 'gridTemplateRows'
  | '--app-shell-bar-height';
interface BarHeightConsumer {
  readonly name: string;
  readonly sourcePath: string;
  readonly moduleSpecifier: string;
  readonly properties: readonly BarHeightProperty[];
}
const BAR_HEIGHT_CONSUMERS = [
  {
    name: 'editor top bar',
    sourcePath: EDITOR_TOP_BAR_SOURCE,
    moduleSpecifier: '@/shared/app-shell',
    properties: ['height'],
  },
  {
    name: 'editor titlebar drag region',
    sourcePath: join(
      SOURCE_ROOT,
      'features/editor/templates/primary/shell/TitlebarDragRegion.tsx',
    ),
    moduleSpecifier: '@/shared/app-shell',
    properties: ['height'],
  },
  {
    name: 'workspace sidebar titlebar',
    sourcePath: join(
      SOURCE_ROOT,
      'features/workspace-dashboard/shell/WorkspaceSidebar.tsx',
    ),
    moduleSpecifier: '@/shared/app-shell',
    properties: ['height'],
  },
  {
    name: 'shared AppShell top bar',
    sourcePath: join(
      SOURCE_ROOT,
      'shared/app-shell/components/TopBar.tsx',
    ),
    moduleSpecifier: '../metrics',
    properties: ['height'],
  },
  {
    name: 'shared titlebar controls',
    sourcePath: join(
      SOURCE_ROOT,
      'shared/app-shell/controls/TitlebarControls.tsx',
    ),
    moduleSpecifier: '../metrics',
    properties: ['height'],
  },
  {
    name: 'shared AppShell frame',
    sourcePath: join(SOURCE_ROOT, 'shared/app-shell/components/Frame.tsx'),
    moduleSpecifier: '../metrics',
    properties: ['--app-shell-bar-height', 'gridTemplateRows'],
  },
] as const satisfies readonly BarHeightConsumer[];

function typeScriptFilesUnder(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return typeScriptFilesUnder(path);
    return entry.isFile() && /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function joined(...parts: readonly string[]): string {
  return parts.join('');
}

function parseTypeScript(sourceFile: string): ts.SourceFile {
  return ts.createSourceFile(
    sourceFile,
    readFileSync(sourceFile, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
}

function importsNamedSymbol(
  sourceFile: ts.SourceFile,
  moduleSpecifier: string,
  symbol: string,
): boolean {
  return sourceFile.statements.some(
    (statement) =>
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text === moduleSpecifier &&
      statement.importClause?.namedBindings !== undefined &&
      ts.isNamedImports(statement.importClause.namedBindings) &&
      statement.importClause.namedBindings.elements.some(
        (element) => (element.propertyName ?? element.name).text === symbol,
      ),
  );
}

function propertyName(node: ts.PropertyName): string | undefined {
  if (
    ts.isIdentifier(node) ||
    ts.isStringLiteral(node) ||
    ts.isNumericLiteral(node)
  ) {
    return node.text;
  }
  return undefined;
}

function containsIdentifier(node: ts.Node, identifier: string): boolean {
  if (ts.isIdentifier(node) && node.text === identifier) return true;
  let found = false;
  ts.forEachChild(node, (child) => {
    if (!found && containsIdentifier(child, identifier)) found = true;
  });
  return found;
}

function propertyUsesSymbol(
  sourceFile: ts.SourceFile,
  property: string,
  symbol: string,
): boolean {
  let found = false;
  function visit(node: ts.Node): void {
    if (
      ts.isPropertyAssignment(node) &&
      propertyName(node.name) === property &&
      containsIdentifier(node.initializer, symbol)
    ) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return found;
}

function parseStyleSheet(styles: string): StyleSheet {
  const stylesheet = parse(styles, { context: 'stylesheet' });
  if (stylesheet.type !== 'StyleSheet') {
    throw new Error(`Expected a stylesheet, received ${stylesheet.type}`);
  }
  return stylesheet;
}

function declarationValues(
  stylesheet: StyleSheet,
  selector: string,
  property: string,
): readonly string[] {
  return stylesheet.children.toArray().flatMap((node) => {
    if (
      node.type !== 'Rule' ||
      generate(node.prelude).trim() !== selector
    ) {
      return [];
    }
    return node.block.children
      .toArray()
      .filter(
        (child): child is Declaration =>
          child.type === 'Declaration' && child.property === property,
      )
      .map((declaration) => generate(declaration.value).trim());
  });
}

function expectBarHeightConsumer(
  consumer: BarHeightConsumer,
): void {
  const sourceFile = parseTypeScript(consumer.sourcePath);
  expect(
    importsNamedSymbol(
      sourceFile,
      consumer.moduleSpecifier,
      BAR_HEIGHT_SYMBOL,
    ),
    `${consumer.name} must import ${BAR_HEIGHT_SYMBOL}`,
  ).toBe(true);
  for (const property of consumer.properties) {
    expect(
      propertyUsesSymbol(sourceFile, property, BAR_HEIGHT_SYMBOL),
      `${consumer.name} must derive ${property} from ${BAR_HEIGHT_SYMBOL}`,
    ).toBe(true);
  }
}

describe('product-global AppShell vocabulary', () => {
  it('contains no retired chrome or metric vocabulary', () => {
    const retiredTerms = [
      joined('editor', '-shell'),
      joined('editor', '-surface'),
      joined('editor', '-control'),
      joined('editor', '-control-hover'),
      joined('editor', '-row-hover'),
      joined('editor', '-inverted'),
      joined('editor', '-inverted-foreground'),
      joined('editor', '-ink'),
      joined('editor', '-label-muted'),
      joined('editor', '-surface-shadow'),
      joined('editor', '-toolbar-active'),
      joined('TITLE', 'BAR_HEIGHT'),
      joined('CANVAS', '_GUTTER'),
      joined('CANVAS', '_CORNER_RADIUS'),
      joined('INSPECTOR', '_WIDTH'),
      joined('INSPECTOR', '_OFFSET'),
      joined('INSPECTOR', '_MODULE_RADIUS'),
      joined('INSPECTOR', '_CONTROLS_TOP'),
      joined('INSPECTOR', '_TOP_OFFSET'),
      joined('macos-titlebar', '-panel-inset'),
      joined('Canvas', 'Shell', 'Frame'),
    ];
    const scannedFiles = [
      ...typeScriptFilesUnder(SOURCE_ROOT),
      ...typeScriptFilesUnder(TEST_ROOT),
      PRODUCT_STYLES_SOURCE,
    ];
    const violations = scannedFiles.flatMap((file) => {
      const source = readFileSync(file, 'utf8');
      return retiredTerms
        .filter((term) => source.includes(term))
        .map((term) => `${relative(PRODUCT_ROOT, file)}: ${term}`);
    });

    expect(violations).toEqual([]);
  });

  it('removes the editor-owned shell metrics module', () => {
    const retiredModule = join(
      SOURCE_ROOT,
      'features',
      'editor',
      'templates',
      'primary',
      'shell',
      'metrics.ts',
    );

    expect(existsSync(retiredModule)).toBe(false);
  });

  it('removes the editor-owned work surface frame', () => {
    const retiredModule = join(
      SOURCE_ROOT,
      'features',
      'editor',
      'templates',
      'primary',
      'shell',
      joined('Canvas', 'Shell', 'Frame.tsx'),
    );

    expect(existsSync(retiredModule)).toBe(false);
  });

  it('links platform titlebar insets to the AppShell frame height', () => {
    const stylesheet = parseStyleSheet(
      readFileSync(PRODUCT_STYLES_SOURCE, 'utf8'),
    );

    expect(
      declarationValues(
        stylesheet,
        '.app-shell-titlebar-inset',
        'padding-top',
      ),
    ).toEqual(['0']);
    expect(
      declarationValues(
        stylesheet,
        '.native-macos .app-shell-titlebar-inset',
        'padding-top',
      ),
    ).toEqual(['var(--app-shell-bar-height)']);
  });

  it('derives every bar-height consumer from the shared metric', () => {
    for (const consumer of BAR_HEIGHT_CONSUMERS) {
      expectBarHeightConsumer(consumer);
    }

    const editorTopBarSource = readFileSync(EDITOR_TOP_BAR_SOURCE, 'utf8');
    expect(editorTopBarSource).not.toContain(joined('h-[', '42px]'));
  });
});

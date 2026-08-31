import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const sourceRoot = fileURLToPath(new URL('../../src/', import.meta.url));
const layoutPath = join(
  sourceRoot,
  'features/editor/templates/primary/Layout.tsx',
);
const aiChatSpacePath = join(
  sourceRoot,
  'features/editor/ai-chat/AiChatSpace.tsx',
);
const layoutRelativePath = relative(sourceRoot, layoutPath);
const aiChatSpaceRelativePath = relative(sourceRoot, aiChatSpacePath);

function listProductionTypeScript(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return listProductionTypeScript(path);
    return ['.ts', '.tsx'].includes(extname(entry.name)) ? [path] : [];
  });
}

const productionFiles = listProductionTypeScript(sourceRoot);
const productionSource = productionFiles
  .map((path) => readFileSync(path, 'utf8'))
  .join('\n');
const layoutSource = readFileSync(layoutPath, 'utf8');
const aiChatSpaceSource = readFileSync(aiChatSpacePath, 'utf8');

function pathContainsRetiredSegment(path: string): boolean {
  return path.split(/[\\/]/u).includes('live-draft');
}

function parseTypeScript(path: string, source: string): ts.SourceFile {
  return ts.createSourceFile(
    path,
    source,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

function moduleSpecifierText(node: ts.Expression | undefined): string | null {
  return node !== undefined &&
    (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    ? node.text
    : null;
}

function sourceImportsRetiredModule(source: string): boolean {
  const ast = parseTypeScript('module-fixture.tsx', source);
  let found = false;
  const visit = (node: ts.Node): void => {
    if (found) return;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const specifier = moduleSpecifierText(node.moduleSpecifier);
      if (specifier !== null && pathContainsRetiredSegment(specifier)) {
        found = true;
        return;
      }
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      const specifier = moduleSpecifierText(node.arguments[0]);
      if (specifier !== null && pathContainsRetiredSegment(specifier)) {
        found = true;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return found;
}

function layoutHasDraftProp(path: string, source: string): boolean {
  if (path !== layoutRelativePath) return false;
  const ast = parseTypeScript(path, source);
  let found = false;
  const visit = (node: ts.Node): void => {
    if (found) return;
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText(ast) === 'AiChatSpace'
    ) {
      found = node.attributes.properties.some(
        (property) =>
          ts.isJsxAttribute(property) &&
          property.name.getText(ast) === 'draft',
      );
      if (found) return;
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return found;
}

function propertyName(node: ts.PropertyName, ast: ts.SourceFile): string {
  if (ts.isIdentifier(node) || ts.isStringLiteral(node)) return node.text;
  if (
    ts.isComputedPropertyName(node) &&
    (ts.isStringLiteral(node.expression) ||
      ts.isNoSubstitutionTemplateLiteral(node.expression))
  ) {
    return node.expression.text;
  }
  return node.getText(ast);
}

function membersHaveDirectDraftProperty(
  members: ts.NodeArray<ts.TypeElement>,
  ast: ts.SourceFile,
): boolean {
  return members.some(
    (member) =>
      ts.isPropertySignature(member) &&
      propertyName(member.name, ast) === 'draft',
  );
}

type LocalTypeDeclarations = {
  readonly aliases: ReadonlyMap<string, readonly ts.TypeAliasDeclaration[]>;
  readonly interfaces: ReadonlyMap<
    string,
    readonly ts.InterfaceDeclaration[]
  >;
};

type DraftPropResolution = 'hasDraft' | 'safe' | 'unresolved';

function combineDraftPropResolutions(
  resolutions: readonly DraftPropResolution[],
): DraftPropResolution {
  if (resolutions.includes('hasDraft')) return 'hasDraft';
  if (resolutions.includes('unresolved')) return 'unresolved';
  return 'safe';
}

function collectLocalTypeDeclarations(ast: ts.SourceFile): LocalTypeDeclarations {
  const aliases = new Map<string, ts.TypeAliasDeclaration[]>();
  const interfaces = new Map<string, ts.InterfaceDeclaration[]>();

  ast.statements.forEach((statement) => {
    if (ts.isTypeAliasDeclaration(statement)) {
      const declarations = aliases.get(statement.name.text) ?? [];
      declarations.push(statement);
      aliases.set(statement.name.text, declarations);
    } else if (ts.isInterfaceDeclaration(statement)) {
      const declarations = interfaces.get(statement.name.text) ?? [];
      declarations.push(statement);
      interfaces.set(statement.name.text, declarations);
    }
  });

  return { aliases, interfaces };
}

function resolveLocalTypeName(
  name: string,
  ast: ts.SourceFile,
  declarations: LocalTypeDeclarations,
  resolving: Set<string>,
): DraftPropResolution {
  if (resolving.has(name)) return 'safe';

  const aliases = declarations.aliases.get(name) ?? [];
  const interfaces = declarations.interfaces.get(name) ?? [];
  if (aliases.length === 0 && interfaces.length === 0) return 'unresolved';

  resolving.add(name);
  try {
    return combineDraftPropResolutions([
      ...aliases.map((declaration) =>
        typeHasEffectiveDirectDraftProperty(
          declaration.type,
          ast,
          declarations,
          resolving,
        ),
      ),
      ...interfaces.map((declaration): DraftPropResolution => {
        if (membersHaveDirectDraftProperty(declaration.members, ast)) {
          return 'hasDraft';
        }
        return combineDraftPropResolutions(
          (declaration.heritageClauses ?? []).flatMap((clause) =>
            clause.types.map((heritageType): DraftPropResolution => {
              if (!ts.isIdentifier(heritageType.expression)) {
                return 'unresolved';
              }
              if (
                ['Readonly', 'Partial', 'Required'].includes(
                  heritageType.expression.text,
                ) &&
                heritageType.typeArguments?.length === 1
              ) {
                return typeHasEffectiveDirectDraftProperty(
                  heritageType.typeArguments[0]!,
                  ast,
                  declarations,
                  resolving,
                );
              }
              return resolveLocalTypeName(
                heritageType.expression.text,
                ast,
                declarations,
                resolving,
              );
            }),
          ),
        );
      }),
    ]);
  } finally {
    resolving.delete(name);
  }
}

function typeHasEffectiveDirectDraftProperty(
  node: ts.TypeNode,
  ast: ts.SourceFile,
  declarations: LocalTypeDeclarations,
  resolving: Set<string>,
): DraftPropResolution {
  if (ts.isTypeLiteralNode(node)) {
    return membersHaveDirectDraftProperty(node.members, ast)
      ? 'hasDraft'
      : 'safe';
  }
  if (ts.isParenthesizedTypeNode(node)) {
    return typeHasEffectiveDirectDraftProperty(
      node.type,
      ast,
      declarations,
      resolving,
    );
  }
  if (ts.isIntersectionTypeNode(node) || ts.isUnionTypeNode(node)) {
    return combineDraftPropResolutions(
      node.types.map((type) =>
        typeHasEffectiveDirectDraftProperty(
          type,
          ast,
          declarations,
          resolving,
        ),
      ),
    );
  }
  if (ts.isTypeReferenceNode(node)) {
    if (!ts.isIdentifier(node.typeName)) return 'unresolved';
    if (
      ['Readonly', 'Partial', 'Required'].includes(node.typeName.text) &&
      node.typeArguments?.length === 1
    ) {
      return typeHasEffectiveDirectDraftProperty(
        node.typeArguments[0]!,
        ast,
        declarations,
        resolving,
      );
    }
    return resolveLocalTypeName(
      node.typeName.text,
      ast,
      declarations,
      resolving,
    );
  }
  if (ts.isImportTypeNode(node)) return 'unresolved';
  return 'safe';
}

function functionHasDirectDraftParameter(
  node: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression,
  ast: ts.SourceFile,
  declarations: LocalTypeDeclarations,
): boolean {
  return node.parameters.some(
    (parameter) =>
      parameter.type !== undefined &&
      typeHasEffectiveDirectDraftProperty(
        parameter.type,
        ast,
        declarations,
        new Set(),
      ) !== 'safe',
  );
}

function aiChatSpaceHasDraftProp(path: string, source: string): boolean {
  if (path !== aiChatSpaceRelativePath) return false;
  const ast = parseTypeScript(path, source);
  const declarations = collectLocalTypeDeclarations(ast);
  return ast.statements.some((statement) => {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name?.text === 'AiChatSpace'
    ) {
      return functionHasDirectDraftParameter(statement, ast, declarations);
    }
    if (!ts.isVariableStatement(statement)) return false;
    return statement.declarationList.declarations.some((declaration) => {
      if (
        !ts.isIdentifier(declaration.name) ||
        declaration.name.text !== 'AiChatSpace' ||
        declaration.initializer === undefined ||
        (!ts.isArrowFunction(declaration.initializer) &&
          !ts.isFunctionExpression(declaration.initializer))
      ) {
        return false;
      }
      return functionHasDirectDraftParameter(
        declaration.initializer,
        ast,
        declarations,
      );
    });
  });
}

describe('retired draft product integration', () => {
  it('keeps the obsolete feature directory and production vocabulary absent', () => {
    expect(existsSync(join(sourceRoot, 'features/live-draft'))).toBe(false);
    expect(
      productionFiles
        .map((path) => relative(sourceRoot, path))
        .filter(pathContainsRetiredSegment),
    ).toEqual([]);
    expect(
      productionFiles.some((path) =>
        sourceImportsRetiredModule(readFileSync(path, 'utf8')),
      ),
    ).toBe(false);
    expect(productionSource).not.toContain('LiveDraftStatus');
    expect(productionSource).not.toContain('Keep draft');
    expect(productionSource).not.toContain('Cancel draft');
  });

  it('keeps the editor shell free of the retired draft prop contract', () => {
    expect(layoutHasDraftProp(layoutRelativePath, layoutSource)).toBe(false);
    expect(
      aiChatSpaceHasDraftProp(aiChatSpaceRelativePath, aiChatSpaceSource),
    ).toBe(false);
  });

  it.each([
    'features/archive/live-draft/index.ts',
    'live-draft/entry.tsx',
    'features\\archive\\live-draft\\entry.ts',
  ])('rejects a relocated retired path segment: %s', (path) => {
    expect(pathContainsRetiredSegment(path)).toBe(true);
  });

  it.each([
    'features/archive/live-drafts/index.ts',
    'features/archive/not-live-draft/index.ts',
  ])('ignores a near-miss source path segment: %s', (path) => {
    expect(pathContainsRetiredSegment(path)).toBe(false);
  });

  it.each([
    "export { retired } from '../live-draft/index'",
    "import retired from './legacy/live-draft'",
    "import /* keep comment */ '../live-draft/side-effect'",
    "const retired = import(\n  '../live-draft/runtime'\n)",
    'const retired = import(`../live-draft/runtime`)',
  ])('rejects a retired relative module specifier', (source) => {
    expect(sourceImportsRetiredModule(source)).toBe(true);
  });

  it.each([
    "// import retired from '../live-draft/comment-only'",
    "const note = \"import('../live-draft/string-only')\"",
    "import preview from '../live-drafts/preview'",
    "export { preview } from '../not-live-draft/preview'",
  ])('ignores non-module text and near-miss module paths', (source) => {
    expect(sourceImportsRetiredModule(source)).toBe(false);
  });

  it.each([
    '<AiChatSpace draft={draftState} />',
    '<AiChatSpace\n  draft = {\n    draftState\n  }\n/>',
    '<AiChatSpace draft={draftState}></AiChatSpace>',
  ])('rejects a draft value prop on Layout', (source) => {
    expect(layoutHasDraftProp(layoutRelativePath, source)).toBe(true);
  });

  it.each([
    'interface AiChatSpaceProps { draft?: DraftState }\nfunction AiChatSpace(props: AiChatSpaceProps) { return null }',
    'interface AiChatSpaceProps {\n readonly\n draft\n ? : DraftState\n}\nfunction AiChatSpace(props: AiChatSpaceProps) { return null }',
    "type AiChatSpaceProps = Readonly<{ 'draft'?: DraftState }>\nfunction AiChatSpace(props: AiChatSpaceProps) { return null }",
    'type AiChatSpaceProps = ({ enabled?: boolean } & Readonly<({ draft?: State })>)\nfunction AiChatSpace(props: AiChatSpaceProps) { return null }',
    'const AiChatSpace = (props: { draft?: State }) => null',
    'const AiChatSpace = function (props: Readonly<{ draft?: State }>) { return null }',
    'type Props = { draft?: State }; function AiChatSpace(props: Props) { return null }',
    'type Props = { draft?: State }; const AiChatSpace = (props: Props) => null',
    'type Props = { draft?: State }; const AiChatSpace = function (props: Props) { return null }',
    'type DraftProps = { draft?: State }; type BaseProps = { enabled?: boolean }; type Props = Readonly<(BaseProps & DraftProps)>; const AiChatSpace = (props: Props) => null',
    'type DraftProps = { draft?: State }; type Props = { disabled?: boolean } | DraftProps; function AiChatSpace(props: Props) { return null }',
    'interface DraftProps { draft?: State } interface Props extends DraftProps {} function AiChatSpace(props: Props) { return null }',
    'interface DraftProps { draft?: State } interface BaseProps extends DraftProps {} interface Props extends BaseProps {} const AiChatSpace = (props: Props) => null',
  ])('rejects optional draft declarations on AiChatSpace', (source) => {
    expect(aiChatSpaceHasDraftProp(aiChatSpaceRelativePath, source)).toBe(
      true,
    );
  });

  it.each([
    "import type { Props } from './props'; function AiChatSpace(props: Props) { return null }",
    'function AiChatSpace(props: MissingLocalProps) { return null }',
    "import type * as Shared from './props'; function AiChatSpace(props: Shared.Props) { return null }",
    "function AiChatSpace(props: import('./props').Props) { return null }",
  ])('fails closed for an unresolved AiChatSpace props type', (source) => {
    expect(aiChatSpaceHasDraftProp(aiChatSpaceRelativePath, source)).toBe(
      true,
    );
  });

  it('does not reject unrelated generic draft concepts', () => {
    expect(
      layoutHasDraftProp(
        layoutRelativePath,
        '<AiChatSpacePreview draft={draftState} />',
      ),
    ).toBe(false);
    expect(
      layoutHasDraftProp(
        layoutRelativePath,
        `const example = '<AiChatSpace draft={draftState} />';
         // <AiChatSpace draft={draftState} />`,
      ),
    ).toBe(false);
    expect(
      layoutHasDraftProp(
        layoutRelativePath,
        '<TokenEditor draft={tokenDraft} />',
      ),
    ).toBe(false);
    expect(
      aiChatSpaceHasDraftProp(
        aiChatSpaceRelativePath,
        'const draft = createTokenDraft();',
      ),
    ).toBe(false);
    expect(
      aiChatSpaceHasDraftProp(
        aiChatSpaceRelativePath,
        'interface TokenEditorProps { draft?: TokenDraft }',
      ),
    ).toBe(false);
    expect(
      aiChatSpaceHasDraftProp(
        aiChatSpaceRelativePath,
        'interface AiChatSpaceProps { editor: { draft?: DraftState } } function AiChatSpace(props: AiChatSpaceProps) { return null }',
      ),
    ).toBe(false);
    expect(
      aiChatSpaceHasDraftProp(
        aiChatSpaceRelativePath,
        'type AiChatSpaceProps = Readonly<{ editor: ({ draft?: State } & EditorState) }>; function AiChatSpace(props: AiChatSpaceProps) { return null }',
      ),
    ).toBe(false);
    expect(
      aiChatSpaceHasDraftProp(
        aiChatSpaceRelativePath,
        'const AiChatSpace = (props: { editor: { draft?: State } }) => null',
      ),
    ).toBe(false);
    expect(
      aiChatSpaceHasDraftProp(
        aiChatSpaceRelativePath,
        'const AiChatSpacePreview = (props: { draft?: State }) => null',
      ),
    ).toBe(false);
    expect(
      aiChatSpaceHasDraftProp(
        aiChatSpaceRelativePath,
        'type Props = { draft?: State }; function AiChatSpace(props: { title: string }) { return null }',
      ),
    ).toBe(false);
    expect(
      aiChatSpaceHasDraftProp(
        aiChatSpaceRelativePath,
        'interface Props { draft?: State } const AiChatSpace = (props: { title: string }) => null',
      ),
    ).toBe(false);
    expect(
      aiChatSpaceHasDraftProp(
        aiChatSpaceRelativePath,
        'interface AiChatSpaceProps { draft?: State } const AiChatSpace = (props: { title: string }) => null',
      ),
    ).toBe(false);
    expect(
      aiChatSpaceHasDraftProp(
        aiChatSpaceRelativePath,
        'type AiChatSpaceProps = { draft?: State }; const AiChatSpace = (props: { title: string }) => null',
      ),
    ).toBe(false);
    expect(
      aiChatSpaceHasDraftProp(
        aiChatSpaceRelativePath,
        'type Props = { editor: { draft?: State } }; function AiChatSpace(props: Props) { return null }',
      ),
    ).toBe(false);
    expect(
      aiChatSpaceHasDraftProp(
        aiChatSpaceRelativePath,
        'interface Left extends Right {} interface Right extends Left {} function AiChatSpace(props: Left) { return null }',
      ),
    ).toBe(false);
    expect(
      aiChatSpaceHasDraftProp(
        aiChatSpaceRelativePath,
        'type Props = { draft?: State }; const AiChatSpacePreview = (props: Props) => null',
      ),
    ).toBe(false);
    expect(
      aiChatSpaceHasDraftProp(
        aiChatSpaceRelativePath,
        `const example = 'interface AiChatSpaceProps { draft?: State }';
         // interface AiChatSpaceProps { draft?: State }`,
      ),
    ).toBe(false);
    expect(
      layoutHasDraftProp(
        'features/tokens/TokenEditor.tsx',
        '<TokenEditor draft={tokenDraft} />',
      ),
    ).toBe(false);
    expect(
      aiChatSpaceHasDraftProp(
        'features/tokens/TokenEditor.tsx',
        'interface TokenEditorProps { draft?: TokenDraft }',
      ),
    ).toBe(false);
  });
});

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '../../../src/capabilities/descriptor';

const CONVERTER_ROOT = fileURLToPath(new URL('../../../src/convert/figma', import.meta.url));

const sourceFiles = (root: string): readonly string[] =>
  readdirSync(root).flatMap((entry) => {
    const path = join(root, entry);
    return statSync(path).isDirectory() ? sourceFiles(path) : /\.tsx?$/.test(entry) ? [path] : [];
  });

interface RefusalSite {
  readonly file: string;
  readonly line: number;
  readonly capability: string;
}

const refusalSites = (): readonly RefusalSite[] =>
  sourceFiles(CONVERTER_ROOT).flatMap((path) => {
    const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
    const sites: RefusalSite[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Unavailable') {
        const capability = node.arguments?.[0];
        if (capability === undefined) throw new Error(`${path}: Unavailable has no capability argument`);

        const literals: string[] = [];
        const collectLiterals = (part: ts.Node): void => {
          if (ts.isStringLiteral(part) || ts.isNoSubstitutionTemplateLiteral(part)) {
            const isTableKey = ts.isElementAccessExpression(part.parent)
              && part.parent.argumentExpression === part
              && ts.isPropertyAccessExpression(part.parent.parent)
              && part.parent.parent.name.text === 'capability';
            if (!isTableKey) literals.push(part.text);
          } else ts.forEachChild(part, collectLiterals);
        };
        collectLiterals(capability);

        // A table-owned `.capability` expression is checked against the same
        // registry in vocabulary/figma.test.ts. Everything else must expose a
        // literal here so a new throw cannot hide behind an opaque expression.
        const tableOwned = capability.getText(source).includes('.capability');
        if (literals.length === 0 && !tableOwned) {
          throw new Error(`${path}: Unavailable capability is not enumerable: ${capability.getText(source)}`);
        }
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        for (const literal of literals) sites.push({ file: path, line, capability: literal });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return sites;
  });

describe('every Figma converter refusal names a registry capability', () => {
  it('enumerates every Unavailable throw and rejects names descriptor.ts does not carry', () => {
    const methods = new Set(CAPABILITIES.map((row) => row.method));
    const ghosts = refusalSites()
      .filter((site) => !methods.has(site.capability))
      .map((site) => `${site.file.slice(CONVERTER_ROOT.length + 1)}:${site.line} → ${site.capability}`);

    expect(ghosts).toEqual([]);
  });
});

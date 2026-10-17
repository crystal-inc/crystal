import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { serializeNodeToSvg } from '../../src/svg-export';

/**
 * SINGLE-OWNER guard for the export routes.
 *
 * The Phase-5 export architecture funnels ALL vector (SVG) output through ONE
 * serializer — `@repo/engine/svg-export`'s `serializeNodeToSvg` — and ALL raster
 * (PNG/JPG) output through ONE channel (`@repo/renderer`'s `ExportChannel`
 * factories; guarded by that package's sibling `canonicalRoutes.test.ts`). The
 * plugin-host bridge and the universal-plugin SDK DELEGATE to these; they never
 * re-implement a route. This test fails the moment a SECOND SVG-document
 * serializer appears anywhere in the app/library source, so a future "quick
 * inline export" can't fork the canonical path silently.
 */

/** Walk up from `process.cwd()` for the monorepo root (the `pnpm-workspace.yaml` marker). */
function findRepoRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 12; i++) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = join(dir, '..');
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(
    'canonicalRoutes: could not locate pnpm-workspace.yaml (repo root)',
  );
}

/** All `.ts` / `.tsx` PRODUCTION source files under `dir` (skips tests + build/vendor). */
function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '__tests__'
    )
      continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (entry.isFile() && /\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

const REPO_ROOT = findRepoRoot();

// Every source tree that could plausibly host an SVG serializer: the engine (the
// owner), the renderer, the shared product, both deployable hosts, and the plugin SDK.
const SCANNED_SRC_DIRS = [
  'packages/engine/src',
  'packages/renderer/src',
  'packages/client/product/src',
  'apps/web/src',
  'apps/native/src',
  'packages/plugins/universal-plugin/src',
].map((p) => join(REPO_ROOT, p));

// The SVG-document namespace, assembled so THIS test file never matches its own
// needle during the scan.
const SVG_DOC_NAMESPACE = ['http://www.w3.org', '2000', 'svg'].join('/');

// Namespace use alone also describes live UI artwork. Exempt only direct DOM
// construction; mixed DOM/export code and unknown uses remain emitters.
function emitsSvgDocument(source: string): boolean {
  const hasNamespace = source.includes(SVG_DOC_NAMESPACE);
  if (
    !hasNamespace &&
    !/\b(XMLSerializer|serializeToString|outerHTML|innerHTML)\b/.test(source)
  )
    return false;
  const file = ts.createSourceFile(
    'source.tsx',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const namespaceNames = new Map<string, number>();
  let foundNamespace = false;
  let domOnly = true;
  let hasSerializationSink = false;
  const isDomArgument = (node: ts.Node): boolean => {
    const call = node.parent;
    return (
      ts.isCallExpression(call) &&
      call.arguments[0] === node &&
      ts.isPropertyAccessExpression(call.expression) &&
      ts.isIdentifier(call.expression.expression) &&
      call.expression.expression.text === 'document' &&
      call.expression.name.text === 'createElementNS'
    );
  };
  const collect = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) && node.text === SVG_DOC_NAMESPACE) {
      foundNamespace = true;
      const declaration = node.parent;
      if (
        ts.isVariableDeclaration(declaration) &&
        ts.isIdentifier(declaration.name) &&
        declaration.initializer === node
      ) {
        namespaceNames.set(declaration.name.text, 0);
        if (ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Export)
          domOnly = false;
      } else if (!isDomArgument(node)) domOnly = false;
    }
    ts.forEachChild(node, collect);
  };
  collect(file);
  const inspect = (node: ts.Node): void => {
    if (
      (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) &&
      ['XMLSerializer', 'serializeToString', 'outerHTML', 'innerHTML'].includes(
        node.text,
      )
    ) {
      domOnly = false;
      hasSerializationSink = true;
    }
    if (ts.isIdentifier(node) && namespaceNames.has(node.text)) {
      const declaration = node.parent;
      if (
        !(ts.isVariableDeclaration(declaration) && declaration.name === node)
      ) {
        if (isDomArgument(node))
          namespaceNames.set(node.text, namespaceNames.get(node.text)! + 1);
        else domOnly = false;
      }
    }
    ts.forEachChild(node, inspect);
  };
  inspect(file);
  return (
    hasSerializationSink ||
    (hasNamespace &&
      (!foundNamespace ||
        !domOnly ||
        [...namespaceNames.values()].some((uses) => uses === 0)))
  );
}

describe('canonical SVG serializer route', () => {
  it.each([
    {
      name: 'live DOM chrome',
      tail: "document.createElementNS(NS, 'svg');",
      emits: false,
    },
    {
      name: 'a string document',
      tail: 'const svg = `<svg xmlns="${NS}"/>`;',
      emits: true,
    },
    {
      name: 'mixed DOM and string output',
      tail: 'document.createElementNS(NS, "svg"); const svg = `<svg xmlns="${NS}"/>`;',
      emits: true,
    },
    {
      name: 'DOM serialized to XML',
      tail: 'const svg = document.createElementNS(NS, "svg"); new XMLSerializer().serializeToString(svg);',
      emits: true,
    },
    {
      name: 'DOM read as markup',
      tail: 'const svg = document.createElementNS(NS, "svg"); const output = svg.outerHTML;',
      emits: true,
    },
    {
      name: 'exported namespace indirection',
      tail: 'export { NS }; document.createElementNS(NS, "svg");',
      emits: true,
    },
  ])(
    'classifies $name without hiding another serializer',
    ({ tail, emits }) => {
      expect(
        emitsSvgDocument(`const NS = '${SVG_DOC_NAMESPACE}'; ${tail}`),
      ).toBe(emits);
    },
  );

  it('detects serialization in a module that imports its DOM builder', () => {
    const imported = "import { make } from './ui';";
    expect(
      emitsSvgDocument(
        `${imported} new XMLSerializer().serializeToString(make());`,
      ),
    ).toBe(true);
    expect(
      emitsSvgDocument(`${imported} const output = make().outerHTML;`),
    ).toBe(true);
    expect(emitsSvgDocument(`${imported} document.body.append(make());`)).toBe(
      false,
    );
  });

  it('exposes exactly one serializer entry (serializeNodeToSvg)', () => {
    expect(typeof serializeNodeToSvg).toBe('function');
  });

  it('keeps runtime SVG document markup in the canonical serializer', () => {
    const emitters = SCANNED_SRC_DIRS.flatMap(sourceFiles)
      .filter((file) => emitsSvgDocument(readFileSync(file, 'utf8')))
      .map((file) => relative(REPO_ROOT, file).replaceAll('\\', '/'));

    // Cursor artwork is imported from static SVG assets. React's inline SVG
    // icons and direct live DOM artwork do not emit serialized documents.
    expect(emitters).toEqual(['packages/engine/src/svg-export/serialize.ts']);
  });

  it('has no second `*ToSvg` serializer function defined anywhere', () => {
    const definitions = new Set<string>();
    for (const file of SCANNED_SRC_DIRS.flatMap(sourceFiles)) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(
        /export\s+(?:async\s+)?function\s+(\w*[Tt]oSvg)\b/g,
      )) {
        definitions.add(match[1]!);
      }
    }
    expect([...definitions]).toEqual(['serializeNodeToSvg']);
  });
});

/**
 * Permanent architecture invariant: the text-body write boundary.
 *
 * A text node's rich-text body is reached through ONE capability —
 * `SceneGraphLike.editTextBody` / `readTextBody` / `getTextBodyRevision` /
 * `textBodyFragment` — and every edit goes through the `TextBodyHandle` it
 * hands out (or `editDetachedTextBody` for a body VALUE no graph owns). That
 * is what lets the storage behind a body change in one place: only the
 * modules allowlisted below know a body is a `Y.XmlFragment` they may write.
 *
 * This test fails when production code outside those modules
 *   - calls a fragment write operation directly (the mark / paragraph / list /
 *     plain-text ops, PM-JSON hydration, y-prosemirror's writers);
 *   - writes through a node's `components.text.doc` with a Yjs mutation; or
 *   - binds a ProseMirror view to a fragment anywhere but the text editor.
 * Route the write through `graph.editTextBody(nodeId, (body) => …)` instead.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../',
);

/** Never scanned: build output, tests and private submodule mounts. */
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  '__tests__',
  '.private',
]);
/** `apps/server` is a symlink into the private `crystal-server` submodule. */
const SKIP_APPS = new Set(['server']);

/** Fragment write operations — the vocabulary behind `TextBodyHandle`. */
const FRAGMENT_WRITE_OPS = [
  'applyMarkToYFragment',
  'applyParagraphAttrToYFragment',
  'applyListKindToYFragment',
  'setPlainTextOnYFragment',
  'materializeTextOverrideOnYFragment',
  'hydrateTextFragment',
  'createInitialTextDoc',
  'prosemirrorJSONToYXmlFragment',
  'prosemirrorToYXmlFragment',
  'updateYFragment',
];

/**
 * The modules that implement bodies: the text subsystem itself (including the
 * handle), the scene's storage writer and body-document store, and the factory that seeds a fresh
 * text node's (not yet stored) body.
 */
const FRAGMENT_WRITE_OWNERS = [
  'packages/engine/src/nodes/text/',
  'packages/engine/src/scene/nodeWrites.ts',
  'packages/engine/src/scene/textBodyStore.ts',
  'packages/engine/src/nodes/typeConfig/defaultComponents.ts',
];

/** The one place a ProseMirror view is bound to a live body. */
const EDITOR_BINDING_OWNERS = [
  'packages/client/product/src/features/text-editor/EditorMount.ts',
];

const YJS_MUTATORS =
  'insert|insertAfter|delete|push|unshift|applyDelta|format|setAttribute|removeAttribute';
const WRITE_THROUGH_NODE_BODY = new RegExp(
  String.raw`components\s*\.\s*text\s*[!?]?\s*\.\s*doc\s*[!]?\s*\.\s*(?:${YJS_MUTATORS})\s*\(`,
);

function safeIsDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Every production `src` root under `apps/*` and `packages/**`. */
function productionRoots(): string[] {
  const roots: string[] = [];
  const visit = (
    dir: string,
    depth: number,
    skip: ReadonlySet<string> = SKIP_DIRS,
  ): void => {
    for (const entry of readdirSync(dir)) {
      if (SKIP_DIRS.has(entry) || skip.has(entry)) continue;
      const path = join(dir, entry);
      if (!safeIsDir(path)) continue;
      const src = join(path, 'src');
      if (safeIsDir(src)) roots.push(src);
      else if (depth > 0) visit(path, depth - 1);
    }
  };
  visit(join(REPO_ROOT, 'apps'), 0, SKIP_APPS);
  visit(join(REPO_ROOT, 'packages'), 1);
  return roots;
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const path = join(dir, entry);
    if (safeIsDir(path)) sourceFiles(path, out);
    else if (/\.(ts|tsx)$/.test(entry) && !/\.d\.ts$/.test(entry))
      out.push(path);
  }
  return out;
}

/** Drop comments so prose naming an operation is not mistaken for a call. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

function owned(file: string, owners: readonly string[]): boolean {
  return owners.some((owner) => file.startsWith(owner));
}

interface Violation {
  readonly file: string;
  readonly rule: string;
}

function scan(): Violation[] {
  const violations: Violation[] = [];
  const opCall = new RegExp(
    String.raw`\b(${FRAGMENT_WRITE_OPS.join('|')})\s*\(`,
  );
  for (const root of productionRoots()) {
    for (const path of sourceFiles(root)) {
      const file = relative(REPO_ROOT, path).split('\\').join('/');
      const code = stripComments(readFileSync(path, 'utf8'));
      const op = opCall.exec(code);
      if (op && !owned(file, FRAGMENT_WRITE_OWNERS))
        violations.push({ file, rule: `calls ${op[1]}()` });
      if (
        WRITE_THROUGH_NODE_BODY.test(code) &&
        !owned(file, FRAGMENT_WRITE_OWNERS)
      )
        violations.push({ file, rule: 'mutates components.text.doc' });
      if (
        /\bySyncPlugin\s*\(/.test(code) &&
        !owned(file, EDITOR_BINDING_OWNERS)
      )
        violations.push({ file, rule: 'binds ySyncPlugin to a body' });
    }
  }
  return violations;
}

describe('text-body write boundary', () => {
  it('scans the production sources it guards', () => {
    const files = productionRoots().flatMap((root) =>
      sourceFiles(root).map((path) => relative(REPO_ROOT, path)),
    );
    // The rule is only as good as its reach: the scan must see the modules
    // that edit bodies through the capability today.
    expect(files).toEqual(
      expect.arrayContaining([
        'packages/engine/src/tokens/binding/writeBack.ts',
        'packages/workspace/src/operations/applyEditIntents.ts',
        'packages/client/product/src/features/editor/core/operations/text/applyTextMark.ts',
        'packages/client/product/src/features/text-editor/keymap.ts',
        'packages/renderer/src/systems/sceneGeometry/textIntrinsicSize.ts',
      ]),
    );
  });

  it('edits text bodies only through the text-body capability', () => {
    expect(scan()).toEqual([]);
  });

  it('recognises each forbidden shape', () => {
    const opCall = new RegExp(
      String.raw`\b(${FRAGMENT_WRITE_OPS.join('|')})\s*\(`,
    );
    expect(
      opCall.test('applyMarkToYFragment(node.components.text.doc, "x", 1)'),
    ).toBe(true);
    expect(
      opCall.test(stripComments('// applyMarkToYFragment(fragment)')),
    ).toBe(false);
    expect(
      WRITE_THROUGH_NODE_BODY.test('node.components.text!.doc.insert(0, [])'),
    ).toBe(true);
    expect(
      WRITE_THROUGH_NODE_BODY.test('node?.components.text?.doc.delete(0, 1)'),
    ).toBe(true);
    expect(
      WRITE_THROUGH_NODE_BODY.test('readPlainText(node.components.text.doc)'),
    ).toBe(false);
  });
});

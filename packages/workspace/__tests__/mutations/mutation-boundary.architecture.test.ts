/**
 * Permanent architecture invariant: the mutation boundary.
 *
 * This is NOT a "deleted code is absent" scan. It is a forward-looking rule with
 * an explicit allowlist of authorized owners: any NEW writer that opens a
 * labeled document action, mutates the document's Yjs maps raw, re-exposes the
 * ambient `LocalScene` mutation surface, or resurrects a retired geometry system
 * must fail here and be routed through the existing owner
 * (`WorkspaceActionRunner` / the owner-bound `LocalScene` / `SceneGeometryProjection`).
 *
 * The single public labeled
 * logical-action boundary is `WorkspaceActionRunner`; the low-level atomic
 * mechanism (`src/atomic/`) and the runner (`src/mutations/`) are the only
 * production homes of `WorkspaceDoc.atomic` / `attachAtomic`. Every UI, renderer,
 * operation, import, plugin, and token writer commits through the runner.
 *
 * There is exactly ONE second class of authorised writer: a text-format patch
 * applier that owns one whole labelled action per call. Today that is
 * `@repo/crystal-format`'s `applyPatch` (`packages/crystal-format/src/scene/
 * applyPatch.ts`): one `workspace.atomic(label, …)` around its entire op loop,
 * with its own per-op ownership and `canAcceptChildInGraph` checks. It bypasses
 * `WorkspaceActionRunner` deliberately for stage 1 (so it carries no action
 * origin and fires no runner commit listeners) because the runner's origin and
 * commit-listener semantics are exactly what agent authorship (stage 4)
 * redesigns; stage 2 import and stage 4 agent writes must decide on a runner
 * seam before either ships. Its allowlist entry is in the `.atomic(` case below.
 *
 * Precedent in this program: the plugin-network transport is guarded by an
 * architecture test forbidding ambient network access. This is the same spirit,
 * one layer down (the document write boundary).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../',
);

/** Directory names never scanned (non-production or harness). */
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  '__tests__',
  // Instrumented harness controls are stripped from both production bundles.
  'e2e-fixtures',
  'spike',
  'bench',
  '.private',
]);

/** Production source roots that could reach the canonical `WorkspaceDoc`. */
function productionRoots(): string[] {
  const roots: string[] = [];
  // Every app's `src` (not just web) so a future TS app cannot silently escape
  // the scan. `apps/native` has no `src/` (Rust `src-tauri`), so it is skipped.
  const appsDir = join(REPO_ROOT, 'apps');
  for (const app of readdirSync(appsDir)) {
    if (SKIP_DIRS.has(app)) continue;
    const src = join(appsDir, app, 'src');
    if (safeIsDir(src)) roots.push(src);
  }
  const packagesDir = join(REPO_ROOT, 'packages');
  for (const pkg of readdirSync(packagesDir)) {
    if (SKIP_DIRS.has(pkg)) continue;
    const src = join(packagesDir, pkg, 'src');
    if (safeIsDir(src)) roots.push(src);
    // packages/server and packages/plugins nest a second level of packages.
    const nested = join(packagesDir, pkg);
    if (safeIsDir(nested) && !safeIsDir(src)) {
      for (const child of readdirSync(nested)) {
        if (SKIP_DIRS.has(child)) continue;
        const childSrc = join(nested, child, 'src');
        if (safeIsDir(childSrc)) roots.push(childSrc);
      }
    }
  }
  return roots;
}

function safeIsDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name))
      out.push(full);
  }
}

/** Every production `.ts`/`.tsx` file (absolute path). */
function productionFiles(): string[] {
  const files: string[] = [];
  for (const root of productionRoots()) walk(root, files);
  return files;
}

/**
 * Strip block + line comments so JSDoc mentions of a forbidden symbol (there are
 * many, e.g. "`doc.atomic(label, fn)`" in docstrings) are not flagged. The `[^:]`
 * guard keeps `https://` intact.
 */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

const rel = (abs: string): string =>
  relative(REPO_ROOT, abs).split('\\').join('/');

const FILES = productionFiles();

interface Cached {
  path: string;
  code: string;
}
const CACHE: Cached[] = FILES.map((path) => ({
  path: rel(path),
  code: stripComments(readFileSync(path, 'utf8')),
}));

function violators(
  predicate: (entry: Cached) => boolean,
  authorizedPrefixes: readonly string[],
): string[] {
  return CACHE.filter(
    (entry) =>
      predicate(entry) &&
      !authorizedPrefixes.some((prefix) => entry.path.startsWith(prefix)),
  )
    .map((entry) => entry.path)
    .sort();
}

describe('mutation boundary architecture invariant', () => {
  it('scans a non-trivial production surface (guard against a broken walk)', () => {
    expect(FILES.length).toBeGreaterThan(500);
  });

  it('opens a labeled document action (`.atomic(`) only through the runner / atomic mechanism', () => {
    // Authorized owners: the atomic MECHANISM (`attachAtomic` installs
    // `doc.atomic`; `atomicWithStackItemMeta` is the stack-item-meta variant)
    // and the runner. Everything else commits through `WorkspaceActionRunner`.
    //
    // `@repo/crystal-format`'s `applyPatch.ts` is a second, narrowly-scoped
    // exception: it is the ONE writer for the `.crystal` text format's
    // `CrystalPatch` (agent/import edits), wraps its entire op
    // loop in exactly one `workspace.atomic(options.label, …)`, and enforces
    // its own ownership/`canAcceptChildInGraph` checks per op; see that
    // package's README ("applyPatch is the ONLY writer into Yjs"). It is not
    // a UI/renderer/operation/import/plugin/token writer in the sense the
    // runner covers, so it is authorized here rather than routed through
    // `WorkspaceActionRunner`.
    const found = violators(
      (e) => /\.atomic\(/.test(e.code),
      [
        'packages/workspace/src/atomic/',
        'packages/workspace/src/mutations/',
        'packages/crystal-format/src/scene/applyPatch.ts',
      ],
    );
    expect(found).toEqual([]);
  });

  it('installs the atomic runtime (`attachAtomic(`) only inside the workspace atomic/doc internals', () => {
    const found = violators(
      (e) => /\battachAtomic\(/.test(e.code),
      [
        'packages/workspace/src/atomic/',
        'packages/workspace/src/design-document/',
      ],
    );
    expect(found).toEqual([]);
  });

  it('never registers or references a retired geometry system', () => {
    // Replaced by the single `SceneGeometryProjection`. These names must not
    // reappear anywhere in production.
    const retired =
      /\b(AutoLayoutSystem|BoundsFitSystem|ConstraintsSystem|TextAutoResizeSystem)\b/;
    const found = violators((e) => retired.test(e.code), []);
    expect(found).toEqual([]);
  });

  it('reaches the raw CRDT write primitive (`transact`) only from storage owners', () => {
    // The raw `transact(ydoc, origin, fn)`, the only thing that writes Yjs
    // document maps directly, stays inside the scene / token / program / doc storage
    // implementation (+ each package's own public barrel). No UI, renderer,
    // plugin, or import call site touches it.
    const importsRawTransact = (code: string): boolean =>
      /import\s*(type\s*)?\{[^}]*\btransact\b[^}]*\}\s*from\s*['"](@repo\/engine\/scene|@repo\/engine\/tokens|\.\.?(\/[^'"]*)?\/(crdt\/)?transact)['"]/.test(
        code,
      );
    const found = violators(
      (e) => importsRawTransact(e.code),
      [
        'packages/engine/src/scene/',
        'packages/engine/src/tokens/',
        'packages/engine/src/programs/',
        'packages/engine/src/crdt/',
        'packages/engine/src/index.ts',
        'packages/workspace/src/design-document/',
        'packages/workspace/src/index.ts',
      ],
    );
    expect(found).toEqual([]);
  });

  it('keeps the ambient `LocalScene` mutation surface gone (owner-bound only)', () => {
    // Every ephemeral writer takes an `OwnedLocalScene` from `forOwner(owner)`.
    // The pre-owner ambient/global mutators must not return as public methods.
    const localScene = CACHE.find(
      (e) => e.path === 'packages/engine/src/scene/LocalScene.ts',
    );
    expect(
      localScene,
      'LocalScene.ts must exist under the scanned surface',
    ).toBeDefined();
    const ambientPublicMethod =
      /^ {2}(addNode|removeNode|override|reparent|reorder|hide|setEnabled|clear|setLocalPreview)\s*\(/m;
    expect(ambientPublicMethod.test(localScene!.code)).toBe(false);
  });

  it('opens a labeled action via the stack-item-meta mechanism only from sanctioned callers', () => {
    // `atomicWithStackItemMeta` / the product wrapper `atomicWithPreSelectionSnapshot`
    // are the ONE sanctioned labeled-action mechanism variant beside
    // `WorkspaceActionRunner`: the selection sidecar's editing-exit needs a
    // pre-write stack-item-meta stamp the runner does not expose. They open a
    // real `doc.atomic` with NO `.atomic(` at the call site, so the `.atomic(`
    // rule above cannot see them: guard their callers explicitly, or "the
    // runner is the only public labeled-action boundary" is convention, not
    // enforced.
    const found = violators(
      (e) =>
        /\b(atomicWithStackItemMeta|atomicWithPreSelectionSnapshot)\s*\(/.test(
          e.code,
        ),
      [
        'packages/workspace/src/atomic/',
        'packages/client/product/src/features/editor/core/workspace/atomicWithPreSelectionSnapshot.ts',
        'packages/client/product/src/features/editor/core/stores/editing.ts',
      ],
    );
    expect(found).toEqual([]);
  });

  it('opens binary-resource atomics through their mechanism and stages only through sanctioned atomic owners', () => {
    const wrapperCallers = violators(
      (e) => /\batomicWithBinaryResources\s*\(/.test(e.code),
      ['packages/workspace/src/atomic/atomicWithBinaryResources.ts'],
    );
    expect(wrapperCallers).toEqual([]);

    // Clipboard paste stages its new resources inside
    // the WorkspaceActionRunner atomic they already run under; staging refuses
    // writes outside an active atomic, so rollback stays with the current owner.
    const stagingCallers = violators(
      (e) => /\.stageBinaryResourcesForAtomic\s*\(/.test(e.code),
      [
        'packages/workspace/src/atomic/atomicWithBinaryResources.ts',
        'packages/client/product/src/features/editor/core/clipboard/createWorkspaceClipboardTransfer.ts',
        // Prepares exact font bytes inside the already-active native write.
        'packages/client/product/src/features/local-library/localResourceOwner.ts',
        // The import batcher stages each chunk inside the same atomic.
        'packages/workspace/src/design-document/WorkspaceDoc.ts',
      ],
    );
    expect(stagingCallers).toEqual([]);
    // Both import paths own an atomic. No other caller may opt into the
    // larger journal budget by going through the batcher.
    const importCallers = violators(
      (e) => /\.stageImportResources\s*\(/.test(e.code),
      [
        'packages/workspace/src/import/finalizeSourceImport.ts',
        'packages/client/product/src/features/crystal-file/importCrystalFile.ts',
      ],
    );
    expect(importCallers).toEqual([]);
  });
});

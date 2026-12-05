/**
 * Permanent architecture invariant: ONE production render-core backend, no Pixi.
 *
 * render-core (Rust/Skia) is the shipping renderer — web = Ganesh/WebGL via WASM,
 * native Tauri = Ganesh/Metal. The legacy PixiJS `CanvasEngine` has been retired
 * ENTIRELY: production must resolve exactly one render-core backend per platform,
 * with NO runtime fallback ladder, NO URL/localStorage/build kill-switch override,
 * NO success-exit WASM stub, and NO production Pixi painter / registration. A
 * failed / missing canonical render-core surfaces a VISIBLE typed fatal startup
 * state — never a silent descent to Pixi.
 *
 * This is a forward-looking rule (like `mutation-boundary.architecture.test.ts`),
 * not a one-off cleanup check: any reintroduction of the backend-switch machinery,
 * a `'pixi'` backend, a Pixi engine/shape/rendering registration, or the stub-exit
 * wasm build must fail here. The user directive is explicit — Pixi never returns.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../../../../',
);

const PRODUCT_SRC = join(REPO_ROOT, 'packages/client/product/src');
const RENDERER_SRC = join(REPO_ROOT, 'packages/renderer/src');

function read(relFromRoot: string): string {
  return readFileSync(join(REPO_ROOT, relFromRoot), 'utf8');
}

/** Strip block + line comments so prose mentions of a forbidden token don't flag. */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

/** Walk a source tree, returning every non-test .ts/.tsx file (absolute path). */
function sourceFiles(root: string): string[] {
  const out: string[] = [];
  const skip = new Set(['node_modules', 'dist', 'build', '__tests__']);
  (function walk(dir: string): void {
    for (const name of readdirSync(dir)) {
      if (skip.has(name)) continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name))
        out.push(full);
    }
  })(root);
  return out;
}

/**
 * Pixi engine / shape / rendering-registration symbols that were the production
 * PixiJS painter surface. Word-boundary matched so `RenderCoreCanvasEngine` (which
 * contains the substring `CanvasEngine`) is never a false positive.
 */
const FORBIDDEN_PIXI_SYMBOLS = [
  'CanvasEngine',
  'ShapeFactory',
  'RectShape',
  'EllipseShape',
  'FrameShape',
  'LineShape',
  'ArrowShape',
  'ImageShape',
  'PathShape',
  'SliceShape',
  'SectionShape',
  'NodeSyncRenderer',
  'SelectionRenderer',
  'HoverRenderer',
  'ContainerLabelRenderer',
  'CornerRadiusRenderer',
  'PathEditRenderer',
  'InstanceRenderer',
  'BackgroundRenderer',
  'PencilPreviewRenderer',
  // The PixiJS shape template-method base + the dead rendering/ plugin layer.
  'BaseShape',
  'RenderingLayer',
  'BaseRenderer',
  'MarqueeRenderer',
  'SnapRenderer',
  'PenPreviewRenderer',
  'GradientPatternCache',
  // The retired MSDF/SDF text-atlas subsystem (render-core bakes text in Rust).
  'msdfAtlasTextEnabled',
  'hasMsdfFont',
  'getMsdfFontFamily',
  'registerMsdfFont',
  'registerStaticMsdfAtlas',
  'createSdfPrewarm',
  'createDocSdfExtractor',
  'attachSubsetLoadObserver',
  'buildDynamicBitmapFont',
] as const;

/** Source files that were the retired Pixi engine + shape/rendering registration. */
const DELETED_SOURCE_FILES = [
  'packages/renderer/src/CanvasEngine.ts',
  'packages/renderer/src/shapes/ShapeFactory.ts',
  'packages/renderer/src/shapes/RectShape.ts',
  'packages/renderer/src/shapes/EllipseShape.ts',
  'packages/renderer/src/shapes/FrameShape.ts',
  'packages/renderer/src/shapes/LineShape.ts',
  'packages/renderer/src/shapes/ArrowShape.ts',
  'packages/renderer/src/shapes/ImageShape.ts',
  'packages/renderer/src/shapes/PathShape.ts',
  'packages/renderer/src/shapes/SliceShape.ts',
  'packages/renderer/src/shapes/SectionShape.ts',
  'packages/renderer/src/rendering/NodeSyncRenderer.ts',
  'packages/renderer/src/rendering/SelectionRenderer.ts',
  'packages/renderer/src/rendering/HoverRenderer.ts',
  'packages/renderer/src/rendering/ContainerLabelRenderer.ts',
  'packages/renderer/src/rendering/CornerRadiusRenderer.ts',
  'packages/renderer/src/rendering/PathEditRenderer.ts',
  'packages/renderer/src/rendering/InstanceRenderer.ts',
  'packages/renderer/src/rendering/BackgroundRenderer.ts',
  'packages/renderer/src/rendering/PencilPreviewRenderer.ts',
  'packages/renderer/src/rendering/helpers/SizeLabel.ts',
  'packages/renderer/src/rendering/helpers/mergedChildren.ts',
  'packages/renderer/src/traits/ClipRegion.ts',
  'packages/renderer/src/traits/DashedBorder.ts',
  'packages/renderer/src/traits/ImageLoader.ts',
  'packages/client/product/src/features/editor/spike/ShadowSsimSpikeScreen.tsx',
  'packages/client/product/src/features/editor/core/workspace/installDevCanvasHooks.ts',
  // The PixiJS shape template-method base + the dead rendering/ plugin layer.
  'packages/renderer/src/shapes/BaseShape.ts',
  'packages/renderer/src/shapes/applyEffects.ts',
  'packages/renderer/src/shapes/helpers.ts',
  'packages/renderer/src/rendering/RenderingLayer.ts',
  'packages/renderer/src/rendering/MarqueeRenderer.ts',
  'packages/renderer/src/rendering/SnapRenderer.ts',
  'packages/renderer/src/rendering/PenPreviewRenderer.ts',
  'packages/renderer/src/rendering/GradientPatternCache.ts',
  // The retired MSDF/SDF text-atlas subsystem and its product boot path.
  'packages/renderer/src/shapes/text/keys.ts',
  'packages/renderer/src/shapes/text/fonts/subsetLoadObserver.ts',
  'packages/client/product/src/features/editor/core/fonts/sdfPrewarmHost.ts',
  'packages/client/product/src/features/editor/core/fonts/bootstrapInterFromMsdf.ts',
] as const;

/** MSDF/SDF text-atlas folders retired wholesale — render-core bakes text in Rust. */
const DELETED_SOURCE_DIRS = [
  'packages/renderer/src/shapes/text/msdf',
  'packages/renderer/src/shapes/text/sdf',
  'packages/renderer/src/shapes/text/render',
] as const;

function readSourceTree(root: string): ReadonlyMap<string, string> {
  return new Map(
    sourceFiles(root).map((file) => [
      file,
      stripComments(readFileSync(file, 'utf8')),
    ]),
  );
}

function requiredSource(
  sources: ReadonlyMap<string, string>,
  relativePath: string,
): string {
  const code = sources.get(join(REPO_ROOT, relativePath));
  if (code === undefined) throw new Error(`Missing source: ${relativePath}`);
  return code;
}

const retiredSymbols = FORBIDDEN_PIXI_SYMBOLS.map((symbol) => ({
  symbol,
  pattern: new RegExp(`\\b${symbol}\\b`),
}));

describe('one production render-core backend (Pixi retired)', () => {
  let productSources: ReadonlyMap<string, string>;
  let rendererSources: ReadonlyMap<string, string>;

  beforeAll(() => {
    productSources = readSourceTree(PRODUCT_SRC);
    rendererSources = readSourceTree(RENDERER_SRC);
  });

  it('uses the installed WASM or native host and surfaces render-core failure', () => {
    const host = requiredSource(
      productSources,
      'packages/client/product/src/platform/ClientHost.ts',
    );
    const engine = requiredSource(
      productSources,
      'packages/client/product/src/features/editor/core/workspace/useCanvasEngine.ts',
    );
    const setup = requiredSource(
      productSources,
      'packages/client/product/src/features/editor/core/engine/setupEngine.ts',
    );

    for (const required of ["kind: 'wasm'", "kind: 'native'", 'createHost']) {
      expect.soft(host, 'ClientHost renderer capability').toContain(required);
    }
    for (const required of [
      'getClientHost().renderer',
      "renderer.kind === 'native'",
      'renderer.createHost',
    ]) {
      expect
        .soft(engine, 'Installed client-host selection')
        .toContain(required);
    }
    for (const forbidden of [
      /RENDERER_OVERRIDE/,
      /localStorage/,
      /URLSearchParams/,
      /VITE_RENDER_CORE/,
      /readUrlOverride/,
      /readStorageOverride/,
      /normalizeOverride/,
      /\bmountPixi\b/,
      /\bcreateEngine\b/,
      /\bnew CanvasEngine\(/,
      /fallbackFrom/,
    ]) {
      expect
        .soft(
          forbidden.test(engine),
          `Renderer selection contains ${forbidden}`,
        )
        .toBe(false);
    }
    expect.soft(engine, 'Renderer failure status').toMatch(/setRendererStatus/);
    expect.soft(engine, 'Visible fatal startup').toMatch(/['"]fatal['"]/);
    expect
      .soft(setup, 'Retired builder export')
      .not.toMatch(/export function createEngine\b/);
    expect
      .soft(setup, 'Retired engine construction')
      .not.toMatch(/\bnew CanvasEngine\(/);
    expect
      .soft(setup, 'Canonical engine builder')
      .toMatch(/createRenderCoreEngine/);
  });

  it('exports none of the retired Pixi symbols through the renderer barrel', () => {
    const barrel = requiredSource(
      rendererSources,
      'packages/renderer/src/index.ts',
    );
    const leaked = retiredSymbols
      .filter(({ pattern }) => pattern.test(barrel))
      .map(({ symbol }) => symbol);
    expect(leaked).toEqual([]);
  });

  it('rejects Pixi construction, retired imports and the Pixi dependency in production and spike sources', () => {
    expect
      .soft(productSources.size, 'Product source walk')
      .toBeGreaterThan(300);
    expect
      .soft(
        existsSync(join(REPO_ROOT, 'pnpm-workspace.yaml')),
        'Repository root',
      )
      .toBe(true);
    const constructions: string[] = [];
    const retiredImports: string[] = [];
    const pixiImports: string[] = [];
    const importRe =
      /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]@repo\/renderer['"]/g;

    for (const [file, code] of [...productSources, ...rendererSources]) {
      const path = file.slice(REPO_ROOT.length + 1);
      if (
        /\bnew CanvasEngine\(/.test(code) ||
        /\bcreateEngine\(/.test(code) ||
        /\bmountPixi\b/.test(code)
      ) {
        constructions.push(path);
      }
      for (const [, specifiers] of code.matchAll(importRe)) {
        for (const { symbol, pattern } of retiredSymbols) {
          if (pattern.test(specifiers))
            retiredImports.push(`${path} → ${symbol}`);
        }
      }
      if (rendererSources.has(file) && /from\s*['"]pixi\.js/.test(code)) {
        pixiImports.push(path);
      }
    }

    expect.soft(constructions, 'Retired Pixi engine calls').toEqual([]);
    expect
      .soft(retiredImports, 'Retired imports from @repo/renderer')
      .toEqual([]);
    expect.soft(pixiImports, 'Renderer imports from pixi.js').toEqual([]);
  });

  it('fails a missing or failed WASM build without a successful stub exit', () => {
    const script = read('packages/render-core/scripts/build-wasm.sh');
    expect.soft(script, 'Successful stub exit').not.toMatch(/exit 0/);
    expect.soft(script, 'Legacy Pixi fallback').not.toMatch(/pixi/i);
    expect.soft(script, 'Missing compiler failure').toMatch(/exit 1/);
  });

  it('does not recreate retired Pixi source files or text-atlas directories', () => {
    const exists = (path: string) => existsSync(join(REPO_ROOT, path));
    expect
      .soft(DELETED_SOURCE_FILES.filter(exists), 'Retired source files')
      .toEqual([]);
    expect
      .soft(DELETED_SOURCE_DIRS.filter(exists), 'Retired source directories')
      .toEqual([]);
  });

  it('declares neither pixi.js nor the dead msdfgen-wasm baker', () => {
    const pkg = read('packages/renderer/package.json');
    expect.soft(pkg, 'Retired Pixi dependency').not.toMatch(/"pixi\.js"/);
    expect.soft(pkg, 'Retired MSDF dependency').not.toMatch(/"msdfgen-wasm"/);
  });
});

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
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../../../');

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
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(full);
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
  // The retired MSDF/SDF text-atlas subsystem + its apps/web boot.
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

describe('one production render-core backend (Pixi retired)', () => {
  it('scans a non-trivial source surface (guards against a broken walk)', () => {
    expect(sourceFiles(PRODUCT_SRC).length).toBeGreaterThan(300);
    expect(existsSync(join(REPO_ROOT, 'pnpm-workspace.yaml'))).toBe(true);
  });

  describe('explicit client-host renderer selection', () => {
    const engineCode = stripComments(
      read('packages/client/product/src/features/editor/core/workspace/useCanvasEngine.ts'),
    );
    const contractCode = stripComments(
      read('packages/client/product/src/platform/ClientHost.ts'),
    );

    it('models only explicit wasm and native renderer capabilities', () => {
      expect(contractCode).toContain("kind: 'wasm'");
      expect(contractCode).toContain("kind: 'native'");
      expect(contractCode).toContain('createHost');
    });

    it('selects the renderer from the installed host without override machinery', () => {
      expect(engineCode).toContain('getClientHost().renderer');
      expect(engineCode).toContain("renderer.kind === 'native'");
      expect(engineCode).toContain('renderer.createHost');
      for (const forbidden of [
        /RENDERER_OVERRIDE/,
        /localStorage/,
        /URLSearchParams/,
        /VITE_RENDER_CORE/,
        /readUrlOverride/,
        /readStorageOverride/,
        /normalizeOverride/,
      ]) {
        expect(forbidden.test(engineCode), `renderer selection must not contain ${forbidden}`).toBe(false);
      }
    });
  });

  describe('useCanvasEngine.ts — no Pixi rung, typed fatal on failure', () => {
    const code = stripComments(
      read('packages/client/product/src/features/editor/core/workspace/useCanvasEngine.ts'),
    );

    it('has no PixiJS mount path', () => {
      expect(/\bmountPixi\b/.test(code)).toBe(false);
    });

    it('does not import or call the Pixi engine builder', () => {
      expect(/\bcreateEngine\b/.test(code)).toBe(false);
      expect(/\bnew CanvasEngine\(/.test(code)).toBe(false);
    });

    it('has no descending fallback ladder to pixi', () => {
      // The one-way `render-core-native → render-core → pixi` descent is gone.
      expect(/fallbackFrom/.test(code)).toBe(false);
    });

    it('surfaces a VISIBLE typed fatal startup state on render-core failure', () => {
      expect(/setRendererStatus/.test(code)).toBe(true);
      expect(/['"]fatal['"]/.test(code)).toBe(true);
    });
  });

  describe('setupEngine.ts — only the render-core engine builder remains', () => {
    const code = stripComments(read('packages/client/product/src/features/editor/core/engine/setupEngine.ts'));

    it('exports no Pixi engine builder and never constructs CanvasEngine', () => {
      expect(/export function createEngine\b/.test(code)).toBe(false);
      expect(/\bnew CanvasEngine\(/.test(code)).toBe(false);
    });

    it('still builds the render-core engine', () => {
      expect(/createRenderCoreEngine/.test(code)).toBe(true);
    });
  });

  describe('@repo/renderer barrel — no Pixi painter / engine exports', () => {
    const barrel = stripComments(read('packages/renderer/src/index.ts'));

    it('exports none of the retired Pixi engine / shape / rendering symbols', () => {
      const leaked = FORBIDDEN_PIXI_SYMBOLS.filter((sym) =>
        new RegExp(`\\b${sym}\\b`).test(barrel),
      );
      expect(leaked).toEqual([]);
    });
  });

  describe('no production or spike Pixi instantiation', () => {
    const files = sourceFiles(PRODUCT_SRC).concat(sourceFiles(RENDERER_SRC));

    it('never constructs the Pixi engine, calls the Pixi builder, or mounts pixi', () => {
      const offenders: string[] = [];
      for (const abs of files) {
        const code = stripComments(readFileSync(abs, 'utf8'));
        if (/\bnew CanvasEngine\(/.test(code) || /\bcreateEngine\(/.test(code) || /\bmountPixi\b/.test(code)) {
          offenders.push(abs.slice(REPO_ROOT.length + 1));
        }
      }
      expect(offenders).toEqual([]);
    });

    it('no product/spike source imports a retired Pixi symbol from @repo/renderer', () => {
      const offenders: string[] = [];
      const importRe = /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]@repo\/renderer['"]/g;
      for (const abs of files) {
        const code = stripComments(readFileSync(abs, 'utf8'));
        let m: RegExpExecArray | null;
        while ((m = importRe.exec(code)) !== null) {
          const specifiers = m[1];
          for (const sym of FORBIDDEN_PIXI_SYMBOLS) {
            if (new RegExp(`\\b${sym}\\b`).test(specifiers)) {
              offenders.push(`${abs.slice(REPO_ROOT.length + 1)} → ${sym}`);
            }
          }
        }
      }
      expect(offenders).toEqual([]);
    });
  });

  describe('build-wasm.sh — a missing/failed wasm build fails, never stub-succeeds', () => {
    const script = read('packages/render-core/scripts/build-wasm.sh');

    it('has no success-exit stub and no PixiJS fallback language', () => {
      expect(/exit 0/.test(script)).toBe(false);
      expect(/pixi/i.test(script)).toBe(false);
    });

    it('fails hard when emcc is unavailable', () => {
      expect(/exit 1/.test(script)).toBe(true);
    });
  });

  describe('retired Pixi source files are gone', () => {
    it.each(DELETED_SOURCE_FILES)('%s does not exist', (rel) => {
      expect(existsSync(join(REPO_ROOT, rel))).toBe(false);
    });

    it.each(DELETED_SOURCE_DIRS)('%s directory does not exist', (rel) => {
      expect(existsSync(join(REPO_ROOT, rel))).toBe(false);
    });
  });

  describe('the pixi.js dependency is gone — renderer paints only via render-core', () => {
    it('no packages/renderer/src file imports pixi.js', () => {
      const offenders = sourceFiles(RENDERER_SRC)
        .filter((abs) => /from\s*['"]pixi\.js/.test(stripComments(readFileSync(abs, 'utf8'))))
        .map((abs) => abs.slice(REPO_ROOT.length + 1));
      expect(offenders).toEqual([]);
    });

    it('renderer package.json declares neither pixi.js nor the dead msdfgen-wasm baker', () => {
      const pkg = read('packages/renderer/package.json');
      expect(/"pixi\.js"/.test(pkg)).toBe(false);
      expect(/"msdfgen-wasm"/.test(pkg)).toBe(false);
    });
  });
});

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(process.cwd(), '../..');
const webLoaderPath = join(process.cwd(), 'src/host/loadRenderCore.web.ts');
const webDeclarationPath = join(process.cwd(), 'src/host/render-core.d.ts');
const productLoaderPath = join(
  root,
  'packages/client/product/src/features/editor/core/engine/renderCore/loadRenderCore.ts',
);
const productDeclarationPath = join(
  root,
  'packages/client/product/src/features/editor/core/engine/renderCore/render-core.d.ts',
);

function readIfPresent(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

const webLoader = readIfPresent(webLoaderPath);
const webDeclaration = readIfPresent(webDeclarationPath);
const productLoader = readFileSync(productLoaderPath, 'utf8');
const productDeclaration = readIfPresent(productDeclarationPath);
const webPackage = JSON.parse(
  readFileSync(join(process.cwd(), 'package.json'), 'utf8'),
) as {
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
};
const productPackage = JSON.parse(
  readFileSync(join(root, 'packages/client/product/package.json'), 'utf8'),
) as { dependencies: Record<string, string> };
const turbo = JSON.parse(readFileSync(join(root, 'turbo.json'), 'utf8')) as {
  tasks: Record<
    string,
    {
      cache?: boolean;
      persistent?: boolean;
      dependsOn?: string[];
      env?: string[];
      inputs?: string[];
      outputs?: string[];
    }
  >;
};

describe('web host render-core loader ownership', () => {
  it('keeps the one concrete generated-module loader in the web host', () => {
    expect(existsSync(webLoaderPath)).toBe(true);
    expect(webLoader).toContain("import('@repo/render-core/dist/render_core.js')");

    const dynamicGeneratedImports = [
      ['web', webLoader],
      ['product', productLoader],
    ].filter(([, source]) =>
      source!.includes("import('@repo/render-core/dist/render_core.js')"),
    );
    expect(dynamicGeneratedImports.map(([owner]) => owner)).toEqual(['web']);

    expect(productLoader).toContain('getClientHost().renderer');
    for (const concreteMarker of [
      '@repo/render-core',
      'WebGL2RenderingContext',
      'HEAPU8',
      '_malloc',
      'FRAME_METRICS_BYTES',
    ]) {
      expect(productLoader).not.toContain(concreteMarker);
    }
  });

  it('keeps the one ambient generated-module declaration with the web loader', () => {
    expect(existsSync(webDeclarationPath)).toBe(true);
    expect(existsSync(productDeclarationPath)).toBe(false);
    const declarationMarker = "declare module '@repo/render-core/dist/render_core.js'";
    expect(
      [webDeclaration, productDeclaration].filter((source) =>
        source.includes(declarationMarker),
      ),
    ).toHaveLength(1);
    expect(webDeclaration).toContain(declarationMarker);
  });

  it('assigns runtime dependencies and WASM preparation to web', () => {
    expect(webPackage.dependencies['@repo/render-core']).toBe('workspace:*');
    expect(webPackage.dependencies['@repo/renderer']).toBe('workspace:*');
    expect(productPackage.dependencies).not.toHaveProperty('@repo/render-core');
    expect(webPackage.scripts['prepare:wasm']).toContain(
      '@repo/render-core ensure:wasm',
    );
    for (const hook of ['predev', 'prebuild', 'prebuild:e2e']) {
      expect(webPackage.scripts[hook]).toContain('pnpm prepare:wasm');
    }
  });

  it('makes web build consumers validate the WASM artifact without caching', () => {
    expect(turbo.tasks['web#dev']).toMatchObject({
      cache: false,
      persistent: true,
      dependsOn: ['//#ensure:links', '@repo/render-core#ensure:wasm'],
    });
    for (const task of ['web#build', 'web#build:e2e']) {
      expect(turbo.tasks[task]).toMatchObject({
        cache: false,
        dependsOn: [
          '^build',
          '//#ensure:links',
          '@repo/render-core#ensure:wasm',
        ],
        env: ['RUSTFLAGS'],
        inputs: ['$TURBO_DEFAULT$', '.env*'],
        outputs: ['dist/**'],
      });
    }
  });
});

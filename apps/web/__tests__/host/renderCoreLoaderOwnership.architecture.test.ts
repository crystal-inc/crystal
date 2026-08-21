import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(process.cwd(), '../..');
const webLoaderPath = join(process.cwd(), 'src/host/loadRenderCore.web.ts');
const webDeclarationPath = join(process.cwd(), 'src/host/render-core.d.ts');
const productLoaderPath = join(
  root,
  'packages/client/product/src/features/editor/core/render-core/loadRenderCore.ts',
);
const productDeclarationPath = join(
  root,
  'packages/client/product/src/shared/render-core/render-core.d.ts',
);

interface SourceFile {
  readonly path: string;
  readonly source: string;
}

function enumerateSourceFiles(directory: string): SourceFile[] {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(directory, entry.name);
      return entry.isDirectory()
        ? enumerateSourceFiles(path)
        : [
            {
              path: relative(root, path).split(sep).join('/'),
              source: readFileSync(path, 'utf8'),
            },
          ];
    })
    .sort((left, right) => left.path.localeCompare(right.path));
}

function matchingPaths(pattern: RegExp): string[] {
  return sourceFiles.flatMap(({ path, source }) =>
    Array.from(source.matchAll(pattern), () => path),
  );
}

// Both source files are required inputs to this architecture check. Read them
// eagerly so a future move is reported as the missing path itself.
const webLoader = readFileSync(webLoaderPath, 'utf8');
const productLoader = readFileSync(productLoaderPath, 'utf8');
const sourceFiles = [
  ...enumerateSourceFiles(join(root, 'apps/web/src')),
  ...enumerateSourceFiles(join(root, 'packages/client/product/src')),
];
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

describe('render-core loader ownership', () => {
  it('keeps the product canvas loader and detached web loader explicit', () => {
    expect(existsSync(webLoaderPath)).toBe(true);
    expect(
      matchingPaths(
        /import\(\s*['"]@repo\/render-core\/dist\/render_core\.js['"]\s*\)/g,
      ),
    ).toEqual([
      'apps/web/src/host/loadRenderCore.web.ts',
      'packages/client/product/src/features/editor/core/render-core/loadRenderCore.ts',
    ]);

    expect(webLoader).toContain(
      "import('@repo/render-core/dist/render_core.js')",
    );

    expect(productLoader).toContain(
      "import('@repo/render-core/dist/render_core.js')",
    );
    expect(productLoader).toContain('WebGL2RenderingContext');
  });

  it('keeps one eagerly-read ambient generated-module declaration in product shared code', () => {
    expect(existsSync(webDeclarationPath)).toBe(false);
    expect(readFileSync(productDeclarationPath, 'utf8')).toContain(
      "declare module '@repo/render-core/dist/render_core.js'",
    );
    expect(
      matchingPaths(
        /declare\s+module\s+['"]@repo\/render-core\/dist\/render_core\.js['"]/g,
      ),
    ).toEqual([
      'packages/client/product/src/shared/render-core/render-core.d.ts',
    ]);
  });

  it('assigns runtime dependencies and WASM preparation to web', () => {
    expect(webPackage.dependencies['@repo/render-core']).toBe('workspace:*');
    expect(webPackage.dependencies['@repo/renderer']).toBe('workspace:*');
    expect(productPackage.dependencies['@repo/render-core']).toBe(
      'workspace:*',
    );
    expect(webPackage.scripts['prepare:wasm']).toContain(
      '@repo/render-core ensure:wasm',
    );
    expect(webPackage.scripts['prepare:web']).toContain(
      'scripts/ensure-links.sh',
    );
    expect(webPackage.scripts['prepare:web']).toContain('pnpm prepare:wasm');
    for (const hook of ['predev', 'prebuild', 'prebuild:e2e']) {
      expect(webPackage.scripts[hook]).toBe('pnpm prepare:web');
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

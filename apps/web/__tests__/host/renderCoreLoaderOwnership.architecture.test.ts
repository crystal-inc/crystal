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
const productPreviewLoaderPath = join(
  root,
  'packages/client/product/src/features/editor/core/render-core/loadPreviewRenderCore.ts',
);
const sceneMirrorLoaderPath = join(
  root,
  'packages/client/product/src/features/editor/core/render-core/loadSceneMirrorViewer.ts',
);
const productDeclarationPath = join(
  root,
  'packages/client/product/src/shared/render-core/render-core.d.ts',
);

interface SourceFile {
  readonly path: string;
  readonly source: string;
}

function readIfPresent(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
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

const webLoader = readIfPresent(webLoaderPath);
const productLoader = readFileSync(productLoaderPath, 'utf8');
const productPreviewLoader = readFileSync(productPreviewLoaderPath, 'utf8');
const sceneMirrorLoader = readFileSync(sceneMirrorLoaderPath, 'utf8');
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
const nativePackage = JSON.parse(
  readFileSync(join(root, 'apps/native/package.json'), 'utf8'),
) as {
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
};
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
  it('keeps the editor renderer in web and restricts Product to preview and scene replay loaders', () => {
    expect(existsSync(webLoaderPath)).toBe(true);
    expect(existsSync(productPreviewLoaderPath)).toBe(true);
    expect(
      matchingPaths(
        /import\(\s*['"]@repo\/render-core\/dist\/render_core\.js['"]\s*\)/g,
      ),
    ).toEqual([
      'apps/web/src/host/loadRenderCore.web.ts',
      'packages/client/product/src/features/editor/core/render-core/loadPreviewRenderCore.ts',
      'packages/client/product/src/features/editor/core/render-core/loadSceneMirrorViewer.ts',
    ]);

    expect(webLoader).toContain(
      "import('@repo/render-core/dist/render_core.js')",
    );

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

    expect(productPreviewLoader).toContain(
      "import('@repo/render-core/dist/render_core.js')",
    );
    for (const visibleRendererMarker of [
      '_set_viewport',
      '_render',
      'samplePixel',
      'FRAME_METRICS_BYTES',
      'WebRenderCoreHostV1',
    ]) {
      expect(productPreviewLoader).not.toContain(visibleRendererMarker);
    }

    // The mirror paints a replay into its own canvas while the editor opens.
    expect(sceneMirrorLoader).toContain('SceneMirrorReplayTarget');
    for (const editorOwnerMarker of [
      'CanvasStateProvider',
      'WebRenderCoreHostV1',
      'samplePixel',
      'FRAME_METRICS_BYTES',
    ]) {
      expect(sceneMirrorLoader).not.toContain(editorOwnerMarker);
    }
    expect(
      matchingPaths(/from\s+['"][^'"]*\/loadSceneMirrorViewer['"]/g),
    ).toEqual([
      'packages/client/product/src/features/editor/core/render-mirror/sceneMirrorPreview.ts',
    ]);
  });

  it('keeps one ambient generated-module declaration beside the shared preview consumer', () => {
    expect(existsSync(webDeclarationPath)).toBe(false);
    expect(existsSync(productDeclarationPath)).toBe(true);
    expect(
      matchingPaths(
        /declare\s+module\s+['"]@repo\/render-core\/dist\/render_core\.js['"]/g,
      ),
    ).toEqual([
      'packages/client/product/src/shared/render-core/render-core.d.ts',
    ]);
  });

  it('assigns the runtime dependency and WASM preparation to both app hosts', () => {
    expect(webPackage.dependencies['@repo/render-core']).toBe('workspace:*');
    expect(webPackage.dependencies['@repo/renderer']).toBe('workspace:*');
    expect(productPackage.dependencies['@repo/render-core']).toBe(
      'workspace:*',
    );
    expect(nativePackage.dependencies['@repo/render-core']).toBe('workspace:*');
    expect(webPackage.scripts['prepare:wasm']).toContain(
      '@repo/render-core ensure:wasm',
    );
    expect(webPackage.scripts['prepare:web']).toContain('pnpm prepare:wasm');
    expect(webPackage.scripts['prepare:web']).toContain(
      'scripts/ensure-links.sh',
    );
    for (const hook of ['predev', 'prebuild', 'prebuild:e2e']) {
      expect(webPackage.scripts[hook]).toMatch(/^pnpm prepare:web( |$)/);
    }
    expect(nativePackage.scripts['prepare:wasm']).toContain(
      '@repo/render-core ensure:wasm',
    );
    for (const hook of [
      'predev:macos',
      'predev:ios',
      'prebuild:macos',
      'prebuild:ios',
    ]) {
      expect(nativePackage.scripts[hook]).toContain('pnpm prepare:wasm');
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

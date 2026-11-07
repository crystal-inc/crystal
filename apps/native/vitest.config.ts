import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
import { transformAsync } from '@babel/core';
import reactCompiler from 'babel-plugin-react-compiler';
// Bundle this TypeScript helper with the config instead of externalizing it to Node.
import { viteExtensions } from '../../packages/tooling/platform-resolution/src/index';
import { harfbuzzjsDist, nativePlatformTarget } from './vite.config';

const resolution = {
  alias: {
    '@': resolve(__dirname, '../../packages/client/product/src'),
    // The app's own alias for harfbuzz-subset's wasm (`fontNormalizerHost.ts`).
    '@harfbuzzjs-dist': harfbuzzjsDist,
  },
  extensions: viteExtensions(nativePlatformTarget),
};

export default defineConfig({
  envDir: false,
  resolve: resolution,
  test: {
    projects: [
      {
        envDir: false,
        define: {
          __NATIVE_PLATFORM_PROBE__: JSON.stringify('tauri'),
        },
        resolve: resolution,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['__tests__/**/*.test.ts'],
        },
      },
      {
        envDir: false,
        resolve: resolution,
        test: {
          name: 'dom',
          environment: 'jsdom',
          setupFiles: [
            '../../packages/client/product/__tests__/_setup/webLocks.ts',
          ],
          include: ['__tests__/**/*.dom.test.tsx'],
        },
      },
      {
        // The native build compiles React. Run the real product integration
        // with that transform so cached imperative render getters cannot hide.
        root: resolve(__dirname, '../../packages/client/product'),
        envDir: false,
        resolve: {
          ...resolution,
          dedupe: ['react', 'react-dom'],
          alias: {
            ...resolution.alias,
            '@test': resolve(
              __dirname,
              '../../packages/client/product/__tests__',
            ),
            '@engine-test': resolve(
              __dirname,
              '../../packages/engine/__tests__',
            ),
          },
        },
        plugins: [
          {
            name: 'code-mode-react-compiler',
            enforce: 'pre',
            async transform(source, id) {
              if (
                !/\/(CodeModeOpening|CodeModeContext|EditorCanvases|EditorSpaceContext)\.tsx$/.test(
                  id,
                )
              )
                return;
              const result = await transformAsync(source, {
                filename: id,
                configFile: false,
                babelrc: false,
                parserOpts: { plugins: ['typescript', 'jsx'] },
                plugins: [reactCompiler],
                sourceMaps: true,
              });
              if (!result?.code)
                throw new Error(`React Compiler skipped ${id}`);
              return { code: result.code, map: result.map };
            },
          },
        ],
        test: {
          name: 'code-mode-compiler',
          environment: 'jsdom',
          testTimeout: 20_000,
          include: [
            '__tests__/editor/core/code-mode/codeModeOpening.dom.test.tsx',
            '__tests__/editor/core/workspace/editorSpacePresentation.dom.test.tsx',
          ],
          setupFiles: [
            'fake-indexeddb/auto',
            './__tests__/_setup/testingLibrary.ts',
            './__tests__/_setup/localStorage.ts',
            './__tests__/_setup/webLocks.ts',
            './__tests__/_setup/clientHost.ts',
            './__tests__/_setup/resizeObserver.ts',
            './__tests__/_setup/elementBox.ts',
            './__tests__/_setup/pointerEvents.ts',
            './__tests__/_setup/canvasTextMeasurement.ts',
          ],
        },
      },
    ],
  },
});

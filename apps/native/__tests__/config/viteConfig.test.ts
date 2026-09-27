import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isFileLoadingAllowed, resolveConfig } from 'vite';
import nativeViteConfig, { browserPreviewEnv } from '../../vite.config';

describe('native Vite runtime dependency boundary', () => {
  it.each(['vite.config.ts', 'vitest.config.ts'])(
    'loads %s without Node TypeScript support',
    (configFile) => {
      // The test runner can transpile TS dependencies and newer Node versions
      // strip types themselves. Neither may hide a config-loader regression.
      const nodeFlags = process.allowedNodeEnvironmentFlags.has(
        '--experimental-strip-types',
      )
        ? ['--no-experimental-strip-types']
        : [];
      const result = spawnSync(
        process.execPath,
        [
          ...nodeFlags,
          '--input-type=module',
          '-e',
          `
            import { loadConfigFromFile } from 'vite';
            const loaded = await loadConfigFromFile(
              { command: 'serve', mode: 'development' },
              process.argv[1],
            );
            if (!loaded) throw new Error('Native configuration was not loaded');
            console.log(JSON.stringify(loaded.config.resolve.extensions));
          `,
          configFile,
        ],
        {
          cwd: fileURLToPath(new URL('../..', import.meta.url)),
          env: { ...process.env, NODE_OPTIONS: '' },
          encoding: 'utf8',
          timeout: 10_000,
        },
      );

      expect(result.status, result.stderr || result.error?.message).toBe(0);
      expect(JSON.parse(result.stdout)[0]).toBe('.tauri.tsx');
    },
  );

  it('deduplicates React singletons across linked workspace packages', () => {
    expect(nativeViteConfig).not.toBeTypeOf('function');
    if (typeof nativeViteConfig === 'function') {
      throw new Error('Expected a static Vite configuration');
    }

    expect(nativeViteConfig.resolve?.dedupe).toEqual(
      expect.arrayContaining(['react', 'react-dom']),
    );
  });

  it('serves linked renderer WASM files from a worktree', async () => {
    const rendererRequire = createRequire(
      resolve(__dirname, '../../../../packages/renderer/package.json'),
    );
    const harfbuzzWasm = resolve(
      dirname(rendererRequire.resolve('harfbuzzjs')),
      'harfbuzz.wasm',
    );
    const renderCoreWasm = realpathSync(
      resolve(
        __dirname,
        '../../../../packages/render-core/dist/render_core.wasm',
      ),
    );
    const config = await resolveConfig(
      {
        configFile: resolve(__dirname, '../../vite.config.ts'),
        root: resolve(__dirname, '../..'),
      },
      'serve',
      'development',
    );

    expect(isFileLoadingAllowed(config, harfbuzzWasm)).toBe(true);
    expect(isFileLoadingAllowed(config, renderCoreWasm)).toBe(true);
  });

  it('returns local OIDC callbacks to the native app through the API proxy', () => {
    if (typeof nativeViteConfig === 'function') {
      throw new Error('Expected a static Vite configuration');
    }
    expect(browserPreviewEnv.VITE_API_URL).toBe('http://localhost:5172');
    expect(nativeViteConfig.server?.proxy?.['/auth']).toMatchObject({
      target: 'http://localhost:3011',
    });
  });

  it('defaults browser preview env only for dev serving, below explicit env', async () => {
    const keys = Object.keys(browserPreviewEnv);
    const saved = new Map(keys.map((key) => [key, process.env[key]]));
    const resolveEnv = async (command: 'serve' | 'build', mode: string) =>
      (
        await resolveConfig(
          {
            configFile: resolve(__dirname, '../../vite.config.ts'),
            root: resolve(__dirname, '../..'),
          },
          command,
          mode,
        )
      ).env;
    try {
      for (const key of keys) delete process.env[key];
      expect(await resolveEnv('serve', 'development')).toMatchObject(
        browserPreviewEnv,
      );

      for (const key of keys) delete process.env[key];
      process.env.VITE_API_URL = 'http://localhost:9999';
      expect(await resolveEnv('serve', 'development')).toMatchObject({
        VITE_API_URL: 'http://localhost:9999',
        VITE_LOCAL_DOCUMENT_CONNECTION: 'true',
      });

      for (const key of keys) delete process.env[key];
      const build = await resolveEnv('build', 'production');
      expect(build.VITE_API_URL).toBeUndefined();
      expect(build.VITE_LOCAL_DOCUMENT_CONNECTION).toBeUndefined();
    } finally {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});

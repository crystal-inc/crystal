import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveConfig } from 'vite';
import webViteConfig from '../../vite.config';
import { DEV_CLIENT_CATALOG_ENV } from '../../../../scripts/dev-stack.ts';

describe('web Vite runtime dependency boundary', () => {
  it.each(['vite.config.ts', 'vitest.config.ts'])(
    'loads %s without Node TypeScript support',
    (configFile) => {
      const output = execFileSync(
        process.execPath,
        [
          ...(process.allowedNodeEnvironmentFlags.has(
            '--no-experimental-strip-types',
          )
            ? ['--no-experimental-strip-types']
            : []),
          '--input-type=module',
          '-e',
          `import { loadConfigFromFile } from 'vite';
           const loaded = await loadConfigFromFile(
             { command: 'serve', mode: 'development' }, process.argv[1]);
           console.log(JSON.stringify(loaded.config.resolve.extensions));`,
          configFile,
        ],
        {
          cwd: resolve(__dirname, '../..'),
          encoding: 'utf8',
          env: { ...process.env, NODE_OPTIONS: '' },
          timeout: 10_000,
        },
      );

      expect(JSON.parse(output)).toEqual(
        expect.arrayContaining(['.web.tsx', '.web.ts', '.tsx', '.ts']),
      );
    },
  );

  it('deduplicates React singletons across linked workspace packages', () => {
    expect(webViteConfig).not.toBeTypeOf('function');
    if (typeof webViteConfig === 'function') {
      throw new Error('Expected a static Vite configuration');
    }

    expect(webViteConfig.resolve?.dedupe).toEqual(
      expect.arrayContaining(['react', 'react-dom']),
    );
  });

  it('serves on the dev stack port and refuses to drift to another one', () => {
    if (typeof webViteConfig === 'function') {
      throw new Error('Expected a static Vite configuration');
    }
    expect(webViteConfig.server).toMatchObject({
      port: 5173,
      strictPort: true,
    });
  });

  it('reads the server catalog when dev serving, below explicit env', async () => {
    const keys = Object.keys(DEV_CLIENT_CATALOG_ENV);
    const saved = new Map(keys.map((key) => [key, process.env[key]]));
    const configFile = resolve(__dirname, '../../vite.config.ts');
    const root = resolve(__dirname, '../..');
    try {
      for (const key of keys) delete process.env[key];
      const dev = await resolveConfig(
        { configFile, root },
        'serve',
        'development',
      );
      expect(dev.env).toMatchObject(DEV_CLIENT_CATALOG_ENV);

      for (const key of keys) delete process.env[key];
      const build = await resolveConfig(
        { configFile, root },
        'build',
        'production',
      );
      for (const key of keys) expect(build.env[key]).toBeUndefined();

      for (const key of keys) process.env[key] = 'false';
      const explicit = await resolveConfig(
        { configFile, root },
        'serve',
        'development',
      );
      for (const key of keys) expect(explicit.env[key]).toBe('false');
    } finally {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});

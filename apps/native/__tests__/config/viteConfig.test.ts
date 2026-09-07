import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import nativeViteConfig from '../../vite.config';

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
});

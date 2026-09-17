import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadEnv } from 'vite';
import nativeViteConfig from '../../vite.config';

describe('native Vite runtime dependency boundary', () => {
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
        expect.arrayContaining(['.tauri.tsx', '.tauri.ts', '.tsx', '.ts']),
      );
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

  it('returns local OIDC callbacks to the native app through the API proxy', () => {
    if (typeof nativeViteConfig === 'function') {
      throw new Error('Expected a static Vite configuration');
    }
    const env = loadEnv('development', resolve(__dirname, '../..'));
    const signInUrl = new URL(env.VITE_AUTH_SIGN_IN_URL!);
    expect(signInUrl.origin).toBe('http://localhost:5172');
    expect(signInUrl.pathname).toBe('/auth/oidc/local/start');
    expect(env.VITE_API_URL).toBe(signInUrl.origin);
    expect(nativeViteConfig.server?.proxy?.['/auth']).toMatchObject({
      target: 'http://localhost:3011',
    });
    expect(
      loadEnv('production', resolve(__dirname, '../..')),
    ).not.toHaveProperty('VITE_AUTH_SIGN_IN_URL');
  });
});

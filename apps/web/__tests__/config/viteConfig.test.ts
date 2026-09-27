import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import webViteConfig from '../../vite.config';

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
});

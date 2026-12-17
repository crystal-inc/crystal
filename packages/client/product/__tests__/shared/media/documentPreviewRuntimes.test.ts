import { createHash } from 'node:crypto';
import { readdir, readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import { documentPreviewRuntimes } from '../../../scripts/document-preview-assets';

const require = createRequire(import.meta.url);
const parsers = [
  ['@extend-ai/react-docx', 'docx_wasm_bg.wasm'],
  ['@extend-ai/react-xlsx', 'duke_sheets_wasm_bg.wasm'],
] as const;

async function installed(name: string) {
  const manifest = await realpath(require.resolve(`${name}/package.json`));
  const { version } = JSON.parse(await readFile(manifest, 'utf8')) as {
    version: string;
  };
  return { dist: join(dirname(manifest), 'dist'), version };
}

type Hook = (this: unknown, ...args: unknown[]) => unknown;
const hook = (plugin: Plugin, name: 'load' | 'transform') =>
  plugin[name] as unknown as Hook;

describe('document preview parsers', () => {
  // A version bump must change only the package and the lockfile: the URL, digest and size
  // follow the installed files, and nothing of the viewers' WebAssembly is bundled.
  it.each(parsers)(
    'point %s at the CDN copy of the installed version, with its digest and size',
    async (name, file) => {
      const { dist, version } = await installed(name);
      const bytes = await readFile(join(dist, file));
      const plugin = documentPreviewRuntimes({ source: 'cdn' });
      const code = (await hook(plugin, 'load').call(
        {},
        `\0${join(dist, file)}?preview-runtime`,
      )) as string;
      expect(JSON.parse(code.replace(/^export default |;$/g, ''))).toEqual({
        url: `https://cdn.jsdelivr.net/npm/${name}@${version}/dist/${file}`,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        bytes: bytes.byteLength,
      });
    },
  );

  it.each(parsers)(
    'leave no WebAssembly of %s for the app bundle to emit',
    async (name) => {
      const { dist, version } = await installed(name);
      const plugin = documentPreviewRuntimes({ source: 'cdn' });
      for (const module of await readdir(dist)) {
        if (!module.endsWith('.js')) continue;
        const id = join(dist, module);
        const code = await readFile(id, 'utf8');
        const result = (await hook(plugin, 'transform').call({}, code, id)) as {
          code: string;
        } | null;
        const output = result?.code ?? code;
        expect(output, module).not.toMatch(
          /new URL\([^)]*\.wasm["']\s*,\s*import\.meta\.url/,
        );
        for (const [, url] of output.matchAll(
          /new URL\("(https:[^"]+\.wasm)"\)/g,
        ))
          expect(url).toMatch(
            new RegExp(
              `^https://cdn\\.jsdelivr\\.net/npm/${name}@${version.replaceAll('.', '\\.')}/dist/[\\w.-]+\\.wasm$`,
            ),
          );
      }
    },
  );
});

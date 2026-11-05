import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

await build({
  entryPoints: {
    mcp: fileURLToPath(new URL('../src/server.ts', import.meta.url)),
    'mcp-worker': fileURLToPath(
      new URL('../src/stdioWorker.ts', import.meta.url),
    ),
  },
  outdir: fileURLToPath(new URL('../dist', import.meta.url)),
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
});

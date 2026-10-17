import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildHtmlRuntimeModule } from './buildHtmlRuntime';

const path = fileURLToPath(
  new URL('../src/html-export/runtime.generated.ts', import.meta.url),
);
const output = await buildHtmlRuntimeModule();
if (process.argv.includes('--check')) {
  if ((await readFile(path, 'utf8')) !== output)
    throw new Error('HTML runtime is stale; regenerate it');
} else await writeFile(path, output);

/**
 * Author-time tools the workspace already installs (sharp for images,
 * playwright-core for capture), loaded from the pnpm store rather than added
 * as landing dependencies.
 */
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

/** `require(name)` from the workspace store's installed copy of `name`. */
export function fromStore(name) {
  const store = join(root, 'node_modules/.pnpm');
  const prefix = `${name.replace('/', '+')}@`;
  const dir = readdirSync(store).find((entry) => entry.startsWith(prefix));
  if (!dir) throw new Error(`${name} is not installed in the workspace store`);
  return createRequire(import.meta.url)(join(store, dir, 'node_modules', name));
}

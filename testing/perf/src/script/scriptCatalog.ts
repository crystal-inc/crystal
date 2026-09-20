import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Script } from './types';

/**
 * The one place that resolves the committed `scripts/*.json` directory into
 * ids and parsed `Script`s. Originally lived inside `gates/scaling.ts` (the
 * scaling-gate executor needs to load a script file by id); relocated here,
 * unchanged, when the CLI (`cli/main.ts`) needed the exact same two
 * operations — "list every committed script id" and "load one by id,
 * failing loudly on a typo" are script-catalog concerns, not gate concerns,
 * and a gate and a CLI both reaching for their own copy is exactly the
 * duplication the repo's import-hygiene rule warns about. `gates/scaling.ts`
 * now imports from here instead of defining its own.
 */
const SCRIPTS_DIR = resolve(import.meta.dirname, '../../scripts');

/** Every committed script id (`scripts/<id>.json`, sorted for a stable, readable order). */
export function listScriptIds(): string[] {
  return readdirSync(SCRIPTS_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -'.json'.length))
    .sort();
}

/**
 * Load `scripts/<scriptId>.json`, failing loudly when the id does not
 * resolve to a committed file (or the file's own `id` disagrees with its
 * filename) rather than letting a caller fail deep inside a scenario run
 * with a less legible error.
 */
export function loadScriptFile(scriptId: string): Script {
  const path = resolve(SCRIPTS_DIR, `${scriptId}.json`);
  if (!existsSync(path)) {
    throw new Error(
      `no script "${scriptId}.json" under ${SCRIPTS_DIR} — known scripts: ${listScriptIds().join(', ')}`,
    );
  }
  const script = JSON.parse(readFileSync(path, 'utf8')) as Script;
  if (script.id !== scriptId) {
    throw new Error(
      `scripts/${scriptId}.json declares id "${script.id}" — filename and id must match`,
    );
  }
  return script;
}

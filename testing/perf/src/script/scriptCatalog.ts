import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Script } from './types';

/** The one place that resolves the committed `scripts/*.json` directory into ids and parsed
 *  `Script`s — both `gates/scaling.ts` and `cli/main.ts` import from here rather than each
 *  keeping their own copy. */
const SCRIPTS_DIR = resolve(import.meta.dirname, '../../scripts');

/** Every committed script id (`scripts/<id>.json`, sorted for a stable, readable order). */
export function listScriptIds(): string[] {
  return readdirSync(SCRIPTS_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -'.json'.length))
    .sort();
}

/** Loads `scripts/<scriptId>.json`, failing loudly when the id doesn't resolve to a committed
 *  file (or the file's own `id` disagrees with its filename). */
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

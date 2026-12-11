/**
 * Build the landing's scene pages into public/scenes/.
 * Run from anywhere: node apps/landing/scripts/build-scenes.mjs [id…]
 *
 * Every folder under apps/landing/scenes/ (except kit/) with a build.mjs is a
 * scene; its default export receives the kit and writes its page.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as kit from '../scenes/kit/build.mjs';

const wanted = process.argv.slice(2);
const scenes = readdirSync(kit.paths.scenes, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== 'kit')
  .map((entry) => entry.name)
  .filter((id) => existsSync(join(kit.paths.scenes, id, 'build.mjs')))
  .filter((id) => wanted.length === 0 || wanted.includes(id));

const missing = wanted.filter((id) => !scenes.includes(id));
if (missing.length) {
  console.error(`Unknown scene: ${missing.join(', ')}`);
  process.exit(1);
}
if (scenes.length === 0) {
  console.log('No scenes to build.');
  process.exit(0);
}

for (const id of scenes) {
  const { default: buildScene } = await import(
    pathToFileURL(join(kit.paths.scenes, id, 'build.mjs')).href
  );
  const file = await buildScene(kit);
  console.log(`Built ${id} → ${file}`);
}

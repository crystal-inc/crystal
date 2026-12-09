/**
 * Writes `fixtures/documents/round-trip.crystal`, the committed input of the
 * `.crystal` round-trip spec (`specs/editor/file/crystal-round-trip.e2e.ts`).
 *
 * The design text is parsed strictly and printed canonically before it is
 * packed, so the fixture is exactly what the product's own export would write
 * for this document and a strict import accepts it with no warnings.
 *
 *   pnpm --filter e2e exec tsx scripts/writeCrystalFixture.ts
 *
 * Regenerate only when `SOURCE` changes: fflate stamps each zip entry with
 * the current time, so a re-run rewrites the committed bytes even when the
 * design is identical.
 *
 * The relative import of `@repo/crystal-format` is deliberate: `testing/e2e`
 * does not depend on the package (a dependency would mean a lockfile change
 * for one generator), so it is imported by path, as
 * `scripts/resumableSyncBrowser.mjs` does for product modules; its own imports
 * resolve from its own workspace.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  pack,
  parse,
  print,
} from '../../../packages/crystal-format/src/index.ts';

const SOURCE = [
  '<Crystal version="1" baseFontSize={16}>',
  '  <Page id="p1" name="Home">',
  '    <Frame id="hero" name="Hero" x={0} y={0} w={400} h={200} fill="#0b1020">',
  '      <Rect id="card" name="Card" x={20} y={20} w={120} h={60} radius={8} fill="#5b6cff" />',
  '      <Text id="title" name="Title" x={160} y={20} w={200} h={40}>',
  '        <span size={24}>Round trip</span>',
  '      </Text>',
  '    </Frame>',
  '  </Page>',
  '</Crystal>',
  '',
].join('\n');

const parsed = parse(SOURCE, { mode: 'strict' });
if (!parsed.ok) {
  throw new Error(
    `round-trip fixture does not parse strictly: ${JSON.stringify(parsed.diagnostics)}`,
  );
}

const out = fileURLToPath(
  new URL('../fixtures/documents/round-trip.crystal', import.meta.url),
);
await mkdir(dirname(out), { recursive: true });
await writeFile(
  out,
  pack({ text: print(parsed.doc), images: new Map(), fonts: [] }),
);
console.log(`wrote ${out}`);

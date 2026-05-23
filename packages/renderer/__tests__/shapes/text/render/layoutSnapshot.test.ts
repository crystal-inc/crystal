/**
 * Layout-snapshot golden corpus — the byte-equivalence contract between the
 * pre-cutover (PIXI.Text-based) `TextShape` and any future implementation
 * (Task 9's Skia/SDF rebuild).
 *
 * Each fixture under `__tests__/fixtures/layout-snapshots/*.json` carries:
 *   - the PM JSON tree to seed the `Y.XmlFragment`
 *   - the `LayoutOptions` to pass to `layoutTextDoc`
 *   - a `baseline` produced by the CURRENT impl at fixture-capture time
 *
 * The test discovers fixtures dynamically — drop a new JSON in the folder
 * (via `_capture.ts`) and it picks up coverage automatically. Numeric fields
 * are rounded to 3 decimals before comparison so ±0.5px FP drift between
 * measurement backends doesn't fail the gate.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';

import { layoutTextDoc } from '../../../../src/shapes/text/layout';
import {
  buildFragmentFromJson,
  reduceToSnapshot,
  type FixtureFile,
} from '../../../fixtures/layout-snapshots/_index';

const FIXTURE_DIR = join(__dirname, '../../../fixtures/layout-snapshots');

const fixtureFiles = readdirSync(FIXTURE_DIR)
  .filter((f) => f.endsWith('.json'))
  .sort();

describe('Layout snapshot byte-equivalence', () => {
  // Sanity: keep the corpus at 20 so an accidental delete fails loudly.
  it('discovers all 20 fixtures', () => {
    expect(fixtureFiles).toHaveLength(20);
  });

  for (const file of fixtureFiles) {
    const fixture = JSON.parse(
      readFileSync(join(FIXTURE_DIR, file), 'utf8'),
    ) as FixtureFile;

    it(`matches baseline for ${fixture.id}`, () => {
      const fragment = buildFragmentFromJson(fixture.fragmentJson);
      const layout = layoutTextDoc(fragment, fixture.options);
      const snapshot = reduceToSnapshot(layout);
      expect(snapshot).toEqual(fixture.baseline);
    });
  }
});

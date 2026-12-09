import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { parseSvg } from '../../src/svg-import';

const FIXTURE_DIR = join(__dirname, 'fixtures');

/** Replace generated ids with a stable placeholder so snapshots are stable. */
function stripIds(obj: unknown): unknown {
  return JSON.parse(JSON.stringify(obj), (key, value) =>
    key === 'id' ? '<id>' : value,
  );
}

describe('SVG corpus snapshots', () => {
  const files = readdirSync(FIXTURE_DIR)
    .filter((f) => f.endsWith('.svg'))
    .sort();
  for (const file of files) {
    it(`parses ${file} to a stable tree`, async () => {
      const svg = readFileSync(join(FIXTURE_DIR, file), 'utf-8');
      const { tree, skipReport } = await parseSvg(svg);
      expect({ tree: stripIds(tree), skipReport }).toMatchSnapshot();
    });
  }
});

/**
 * This package's half of the CRY-168 guard: a Figma spelling the shared
 * vocabulary owns may not appear in this package's figma code.
 *
 * There is a twin of this in Crystal's product package covering the `.fig`
 * importer, the other reader of the same tables. Two guards rather than one
 * because a lower-layer package must not reach up into a higher one to police it
 * (`.oneagent/rules/import-hygiene.md` §3), and because a contributor running
 * `pnpm --filter @glaze/universal-plugin test` should get the answer for the code
 * they are editing without running Crystal's suite. The ~25 lines of directory
 * walking are duplicated; the DECISION — which spellings are owned — is not, and
 * that is the part drift lives in.
 *
 * Comments are stripped first: naming a value while explaining yourself is
 * documentation, not a second copy. Both a quoted literal (`case 'PASS_THROUGH':`)
 * and an unquoted object key (`{ MIN: 'min' }`) count, because every table CRY-168
 * removed was written in the second shape.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FIGMA_BLEND_MODES,
  FIGMA_CONSTRAINTS,
  FIGMA_FLEX_CROSS_ALIGNS,
  FIGMA_FLEX_MODES,
  FIGMA_FLEX_POSITIONING,
  FIGMA_FLEX_PRIMARY_ALIGNS,
  FIGMA_FLEX_SIZINGS,
  FIGMA_FLEX_WRAP,
  FIGMA_IMAGE_SCALE_MODES,
  FIGMA_LAYOUT_GRID_ALIGNMENTS,
  FIGMA_LAYOUT_GRID_PATTERNS,
  FIGMA_PAINT_KINDS,
  FIGMA_STROKE_ALIGNS,
  FIGMA_STROKE_CAPS,
  figmaSpellings,
  type FigmaReading,
} from '../../src/vocabulary/figma';

// Annotated, because the tables key on different canonical unions and an
// unannotated array literal would make TypeScript infer one union across all of
// them. Only the Figma-side spellings matter here, and every table has those.
const TABLES: ReadonlyArray<Readonly<Record<string, FigmaReading>>> = [
    FIGMA_BLEND_MODES,
    FIGMA_CONSTRAINTS,
    FIGMA_STROKE_ALIGNS,
    FIGMA_STROKE_CAPS,
    FIGMA_IMAGE_SCALE_MODES,
    FIGMA_PAINT_KINDS,
    FIGMA_LAYOUT_GRID_PATTERNS,
    FIGMA_LAYOUT_GRID_ALIGNMENTS,
    FIGMA_FLEX_MODES,
    FIGMA_FLEX_PRIMARY_ALIGNS,
    FIGMA_FLEX_CROSS_ALIGNS,
    FIGMA_FLEX_SIZINGS,
    FIGMA_FLEX_POSITIONING,
    FIGMA_FLEX_WRAP,
];

const OWNED: ReadonlySet<string> = new Set(TABLES.flatMap((table) => figmaSpellings(table)));

/**
 * Everywhere in this package that speaks figma's value vocabulary.
 *
 * `backends/figma` is on the list because leaving it off is what let a second
 * copy of the image scale-mode table live in `adapter.ts` through the whole of
 * CRY-168's first pass — the guard read the converter and nothing else, so the
 * copy one directory over was invisible. `src/vocabulary` is deliberately absent:
 * it is the one place the spellings belong.
 */
const PACKAGE_ROOT = fileURLToPath(new URL('../../', import.meta.url));

const ROOTS: readonly string[] = [
  'src/convert/figma',
  'src/backends/figma',
  'src/frontends/facade/figma',
  // The fake figma host, because a fake that restates a spelling teaches the next
  // reader it is theirs to restate.
  'src/testing',
].map((rel) => `${PACKAGE_ROOT}${rel}`);

interface Waiver {
  /**
   * Path relative to the PACKAGE root, not to a scanned root and never a bare
   * basename. All but one scanned root is flat, so a basename key would let a
   * future `convert/figma/adapter.ts` inherit the backend adapter's waiver.
   */
  readonly file: string;
  readonly spellings: readonly string[];
  readonly reason: string;
}

const WAIVERS: readonly Waiver[] = [
  {
    file: 'src/convert/figma/effect.ts',
    spellings: ['NORMAL'],
    reason:
      "figma's `blurType` enum reuses `NORMAL` for a blur that is not progressive. The effect's own blend mode, which IS the shared vocabulary, reads FIGMA_BLEND_MODES.normal.figma in this same file",
  },
  {
    file: 'src/backends/figma/adapter.ts',
    spellings: ['MIN', 'MAX', 'CENTER', 'STRETCH', 'SCALE', 'IMAGE', 'COLOR'],
    reason:
      "three different concepts reusing these words, none of them a mapping this vocabulary owns: the local TYPE declarations mirroring figma's own node property unions (which restate the constraint enum as a TYPE, never as a map), a `paint.type === 'IMAGE'` filter that picks WHICH paint to patch rather than reading what a paint means, and the figma VARIABLE type enum (FLOAT|COLOR). Two MAPPINGS that used to live here are gone: the image scale mode (CRY-168) reads figmaScaleModeForFit, and the AUTO-LAYOUT alignment / sizing / mode switches (CRY-164) read convert/figma/flexLayout, which reads the shared tables",
  },
  {
    file: 'src/convert/figma/flexLayout.ts',
    spellings: ['NONE', 'HORIZONTAL', 'VERTICAL', 'MIN', 'CENTER', 'MAX', 'SPACE_BETWEEN', 'BASELINE', 'FIXED', 'HUG', 'FILL', 'AUTO', 'ABSOLUTE', 'NO_WRAP', 'WRAP'],
    reason:
      "the two exported interfaces mirror figma's OWN auto-layout property unions verbatim (layoutMode, primaryAxisAlignItems, counterAxisAlignItems, layoutSizing*, layoutPositioning) so the backend can narrow a live node to them. They are TYPE declarations, never a map: every value-to-meaning decision in this file goes through FIGMA_FLEX_* in the shared vocabulary, in both directions",
  },
  {
    file: 'src/testing/fakeFigma.ts',
    spellings: [
      'MIN', 'MAX', 'CENTER', 'INSIDE', 'OUTSIDE', 'STRETCH', 'NONE', 'FILL', 'COLOR',
      'HORIZONTAL', 'VERTICAL', 'SPACE_BETWEEN', 'BASELINE', 'FIXED', 'HUG', 'AUTO', 'ABSOLUTE',
    ],
    reason:
      "the fake mirrors figma's own property TYPE unions verbatim (strokeAlign, layoutMode, primaryAxisAlignItems, counterAxisAlignItems, layoutSizing, layoutPositioning, layoutAlign, variable resolvedType); none of it maps a value to a meaning. Every DEFAULT that IS this vocabulary reads the table — a fresh node's blendMode and strokeAlign (CRY-168), and its layoutMode, layoutSizing and layoutPositioning (CRY-164)",
  },
  {
    file: 'src/frontends/facade/figma/node.ts',
    spellings: ['SCALE'],
    reason: "an export CONSTRAINT type (SCALE/WIDTH/HEIGHT), unrelated to the constraint pin of the same name",
  },
];

const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;
const LINE_COMMENT = /\/\/.*$/gm;
const SPELLING_PATTERNS: readonly RegExp[] = [
  /['"`]([A-Z][A-Z0-9_]*)['"`]/g,
  /(?:^|[{,(\s])([A-Z][A-Z0-9_]*)\s*:/gm,
];

function sourceFiles(root: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(root)) {
    const path = join(root, entry);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.tsx?$/.test(entry)) out.push(path);
  }
  return out;
}

function ownedSpellingsIn(path: string): Set<string> {
  const code = readFileSync(path, 'utf8').replace(BLOCK_COMMENT, '').replace(LINE_COMMENT, '');
  const found = new Set<string>();
  for (const pattern of SPELLING_PATTERNS) {
    for (const match of code.matchAll(pattern)) {
      if (OWNED.has(match[1]!)) found.add(match[1]!);
    }
  }
  return found;
}

/** Every scanned file, as `[package-relative path, absolute path]`. */
const scanned = (): ReadonlyArray<readonly [string, string]> =>
  ROOTS.flatMap((root) => sourceFiles(root).map((path) => [path.slice(PACKAGE_ROOT.length), path] as const));

describe('one source of truth for what a Figma value means (this package)', () => {
  it('finds every root it means to scan', () => {
    // A guard that walks an empty directory passes for ever and protects nothing.
    for (const root of ROOTS) expect(sourceFiles(root).length, root).toBeGreaterThan(0);
  });

  it('no file carries a second copy of a shared mapping', () => {
    const offences: string[] = [];
    for (const [rel, path] of scanned()) {
      const allowed = new Set(WAIVERS.find((waiver) => waiver.file === rel)?.spellings ?? []);
      for (const spelling of ownedSpellingsIn(path)) {
        if (!allowed.has(spelling)) {
          offences.push(
            `${rel} spells "${spelling}", which src/vocabulary/figma already owns. ` +
              'Read it from the shared table, or add a waiver saying which DIFFERENT concept this is.',
          );
        }
      }
    }
    expect(offences.sort()).toEqual([]);
  });

  it('holds no waiver for a spelling that no longer occurs', () => {
    const stale: string[] = [];
    for (const waiver of WAIVERS) {
      const match = scanned().find(([rel]) => rel === waiver.file);
      if (match === undefined) {
        stale.push(`${waiver.file}: waived but no such file`);
        continue;
      }
      const found = ownedSpellingsIn(match[1]);
      for (const spelling of waiver.spellings) {
        if (!found.has(spelling)) stale.push(`${waiver.file}: "${spelling}" is waived but never occurs`);
      }
    }
    expect(stale.sort()).toEqual([]);
  });

  it('gives every waiver a reason a reader can disagree with', () => {
    for (const waiver of WAIVERS) {
      expect(waiver.reason.length, waiver.file).toBeGreaterThan(40);
      expect(waiver.spellings.length, waiver.file).toBeGreaterThan(0);
    }
  });
});

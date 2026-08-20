/**
 * The guard that makes a SECOND copy of a Figma mapping fail a test.
 *
 * Merging the tables was the easy half of CRY-168. Without this, the next time
 * either converter grows a value the obvious edit is a fresh `case 'SOMETHING':`
 * beside the code that needs it, and the two tables drift apart again — which is
 * exactly how `PASS_THROUGH` came to mean two different things without anyone
 * noticing until a real document went through.
 *
 * The rule: **a Figma spelling the shared vocabulary already owns may not appear
 * as a string literal in either converter.** The owned set is DERIVED from the
 * tables, so the guard grows as the vocabulary grows and cannot go stale.
 *
 * Comments are stripped before scanning. A comment naming a value is
 * documentation, and this is not a rule against explaining yourself.
 *
 * Where a spelling legitimately appears for a DIFFERENT concept — Figma reuses
 * `CENTER` for constraints, stroke alignment, auto-layout, text alignment and
 * grid alignment, and `NONE` for a stroke cap, a node type and an arrowhead —
 * the file says so in {@link WAIVERS}, with a reason. A waiver naming a spelling
 * that no longer occurs fails too, so the list cannot rot into a wishlist.
 *
 * This guard covers the `.fig` importer only. Its twin in
 * `@crystal/universal-plugin` covers that package's figma converter, backend and
 * façade — including `backends/figma/adapter.ts`, which held a second copy of the
 * image scale-mode table through this ticket's first pass precisely because the
 * first version of this guard read `convert/figma` and nothing else.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FIGMA_BLEND_MODES,
  FIGMA_CONSTRAINTS,
  FIGMA_IMAGE_SCALE_MODES,
  FIGMA_LAYOUT_GRID_ALIGNMENTS,
  FIGMA_LAYOUT_GRID_PATTERNS,
  FIGMA_PAINT_KINDS,
  FIGMA_STROKE_ALIGNS,
  FIGMA_STROKE_CAPS,
  figmaSpellings,
  type FigmaReading,
} from '@crystal/universal-plugin/vocabulary/figma';

/** Every Figma spelling the shared tables own, derived — never re-listed. */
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
];

const OWNED: ReadonlySet<string> = new Set(TABLES.flatMap((table) => figmaSpellings(table)));

/**
 * The `.fig` importer — this package's reader of the tables, and the only tree
 * this guard scans.
 *
 * Its twin covering the OTHER reader lives in
 * `packages/plugins/universal-plugin/__tests__/vocabulary/singleSource.test.ts`,
 * beside the code it polices. Two guards rather than one reaching across, because
 * a contributor running only the SDK's suite should get the answer for the code
 * they are editing, and because that package must not depend on Crystal's tests
 * to be told it grew a duplicate. The duplicated part is the directory walk; the
 * DECISION — which spellings are owned — comes from the one shared table.
 */
const PACKAGE_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const IMPORTER = `${PACKAGE_ROOT}src/features/figma-import`;

interface Waiver {
  /**
   * Path relative to the PACKAGE root, not a bare basename — the importer has a
   * `mutations/` subdirectory, so a basename key would let a file of the same name
   * one level down inherit an allowance written for its neighbour.
   */
  readonly file: string;
  /** The owned spellings this file may carry, and only these. */
  readonly spellings: readonly string[];
  /** Why this is not a second copy of a shared mapping. */
  readonly reason: string;
}

const WAIVERS: readonly Waiver[] = [
  {
    file: 'src/features/figma-import/buildTree.ts',
    spellings: ['NONE'],
    reason: "a `.fig` NODE TYPE default for a node change that carries none — not the stroke cap of the same name",
  },
  {
    file: 'src/features/figma-import/convertNode.ts',
    spellings: ['NONE'],
    reason: 'the same node-type sentinel, in the set of node types the importer skips',
  },
  {
    file: 'src/features/figma-import/convertArrowheads.ts',
    spellings: ['ARROW_LINES', 'ARROW_EQUILATERAL', 'TRIANGLE_FILLED', 'DIAMOND_FILLED', 'NONE'],
    reason:
      "figma's endpoint decorations read as an ARROWHEAD here and as a dash CAP in the shared cap table — two concepts sharing one figma enum, and the cap row says so. Merging them would claim a line's arrowhead and its dash ends are one decision",
  },
  {
    file: 'src/features/figma-import/convertExportSettings.ts',
    spellings: ['SCALE'],
    reason: "an export CONSTRAINT type (`SCALE`/`WIDTH`/`HEIGHT`), unrelated to the constraint pin of the same name",
  },
  {
    file: 'src/features/figma-import/convertLayout.ts',
    spellings: ['CENTER', 'MAX', 'STRETCH', 'NONE'],
    reason: 'auto-layout alignment and stack mode, which reuse the constraint words for a different concept. Auto-layout is not a table CRY-168 merged',
  },
  {
    file: 'src/features/figma-import/convertText.ts',
    spellings: ['CENTER', 'SOLID'],
    reason:
      'text alignment, and a text-decoration STYLE that happens to spell `SOLID`. The one paint-kind check here picks WHICH paint supplies a text colour rather than reading what the paint means',
  },
  {
    file: 'src/features/figma-import/parseFigFile.ts',
    spellings: ['COLOR'],
    reason:
      'the kiwi FILE-FORMAT schema — a component-property TYPE. This module decodes the format and does not map any value to a Crystal meaning, which is the whole reason the mapping lives elsewhere',
  },
];

const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;
const LINE_COMMENT = /\/\/.*$/gm;

/**
 * The two shapes a Figma spelling appears in, and BOTH are needed.
 *
 * A quoted literal is the obvious one (`case 'PASS_THROUGH':`). The second is the
 * shape every table this ticket deleted actually had — an object whose KEYS are
 * the Figma spellings, unquoted:
 *
 * ```ts
 * const FIGMA_CONSTRAINT: Record<string, ConstraintValue> = { MIN: 'min', MAX: 'max' };
 * ```
 *
 * A guard that only read quoted literals passed a deliberately reintroduced copy
 * of exactly that table during the mutation test, which is how this second pattern
 * came to exist.
 */
const SPELLING_PATTERNS: readonly RegExp[] = [
  /['"`]([A-Z][A-Z0-9_]*)['"`]/g,
  /(?:^|[{,(\s])([A-Z][A-Z0-9_]*)\s*:/gm,
];

function sourceFiles(root: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(root)) {
    const path = join(root, entry);
    if (statSync(path).isDirectory()) {
      out.push(...sourceFiles(path));
    } else if (/\.tsx?$/.test(entry)) {
      out.push(path);
    }
  }
  return out;
}

/** Owned spellings appearing in `path` as a literal or an object key, comments removed. */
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
  sourceFiles(IMPORTER).map((path) => [path.slice(PACKAGE_ROOT.length), path] as const);

describe('one source of truth for what a Figma value means', () => {
  it('finds the importer where it expects it', () => {
    // A guard that scans an empty directory passes for ever and protects nothing.
    expect(sourceFiles(IMPORTER).length, IMPORTER).toBeGreaterThan(5);
  });

  it('carries the whole shared vocabulary in its owned set', () => {
    // Derived, so this cannot drift — but a table dropped from the list above
    // would silently shrink the guard, and these two prove it did not.
    expect(OWNED.has('PASS_THROUGH')).toBe(true);
    expect(OWNED.has('GRADIENT_RADIAL')).toBe(true);
    expect(OWNED.size).toBeGreaterThan(35);
  });

  it('no file carries a second copy of a shared mapping', () => {
    const offences: string[] = [];
    for (const [rel, path] of scanned()) {
      const allowed = new Set(WAIVERS.find((waiver) => waiver.file === rel)?.spellings ?? []);
      for (const spelling of ownedSpellingsIn(path)) {
        if (!allowed.has(spelling)) {
          offences.push(
            `${rel} spells "${spelling}", which @crystal/universal-plugin/vocabulary/figma already owns. ` +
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

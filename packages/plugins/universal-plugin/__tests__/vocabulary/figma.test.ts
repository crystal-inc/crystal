/**
 * The shared figma vocabulary, and the invariants that keep it honest.
 *
 * These are not tests of a converter — the converters have their own. They are
 * tests of the TABLE: that its read direction inverts cleanly, that what it claims
 * about the neutral vocabulary is true of the neutral vocabulary, and that every
 * capability it names is a row the registry actually carries.
 *
 * That last one is the whole point of the `capability` column. Before CRY-168 the
 * registry called `node.gradientFill` `degrade` on figma while the converter threw
 * for `node.radialGradientFill`, a method with no registry row at all — one
 * question, two answers, in two places that could not see each other.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { CAPABILITIES } from '../../src/capabilities/descriptor';
import { isNeutralBlendMode, NEUTRAL_BLEND_MODES } from '../../src/blendMode';
import { IMAGE_SCALE_MODES, isImageFit } from '../../src/image';
import {
  FIGMA_BLEND_MODES,
  FIGMA_FLEX_PRIMARY_ALIGNS,
  FIGMA_IMAGE_SCALE_MODES,
  FIGMA_PAINT_KINDS,
  FIGMA_TABLES,
  FIGMA_UNMODELLED_VOCABULARY,
  figmaAffineToFlat6,
  figmaReader,
  figmaScaleModeForFit,
  figmaSpellings,
  flat6ToFigmaAffine,
  readFigmaBlendMode,
  readFigmaFlexPrimaryAlign,
  readFigmaPaintKind,
} from '../../src/vocabulary/figma';

describe('every table inverts cleanly', () => {
  for (const [name, table] of FIGMA_TABLES) {
    it(`${name}: each figma spelling reads back as exactly one canonical value`, () => {
      // `figmaReader` throws on a spelling two rows both claim, so simply building
      // it is the assertion; the count check catches a row that lost its spelling.
      const reader = figmaReader(table);
      // A row whose `figma` is `null` contributes no spelling — figma has no
      // word for that canonical value — so it is not counted.
      const declared = Object.values(table).reduce(
        (total, row) => total + (row.figma === null ? 0 : 1) + (row.alsoRead?.length ?? 0),
        0,
      );
      expect(reader.size).toBe(declared);
    });

    it(`${name}: the write spelling of every canonical value reads back as that value`, () => {
      const reader = figmaReader(table);
      for (const [canonical, row] of Object.entries(table)) {
        if (row.figma === null) continue;
        expect(reader.get(row.figma), `${row.figma} → ${canonical}`).toBe(canonical);
      }
    });

    it(`${name}: a spelling only READ never doubles as one we write`, () => {
      const written = new Set(Object.values(table).flatMap((row) => (row.figma === null ? [] : [row.figma])));
      for (const row of Object.values(table)) {
        for (const spelling of row.alsoRead ?? []) {
          expect(written.has(spelling), `${spelling} is both read-only and written`).toBe(false);
        }
      }
    });

    it(`${name}: a value figma has no spelling for explains why`, () => {
      for (const [canonical, row] of Object.entries(table)) {
        if (row.figma !== null) continue;
        // The mirror of the rule below, and the same argument: a canonical value
        // figma cannot express is a DECLARATION, so it has to say something. A
        // bare `figma: null` is the silence the table exists to replace.
        expect(row.note, `${canonical} claims figma has no spelling for it`).toBeTruthy();
      }
    });

    it(`${name}: a row outside the neutral vocabulary explains who reads it`, () => {
      for (const [canonical, row] of Object.entries(table)) {
        if (row.neutral) continue;
        // The never-silent rule applied to the table itself: a value one side
        // handles and the other does not is a DECLARATION a reader can check, so
        // it has to say something. A bare `neutral: false` is silence with a flag.
        expect(row.note, `${canonical} claims to be outside the neutral vocabulary`).toBeTruthy();
      }
    });
  }
});

describe('the shared table registry cannot omit an exported decision table', () => {
  it('requires every FIGMA_* table declaration to register itself where it is defined', () => {
    const path = fileURLToPath(new URL('../../src/vocabulary/figma.ts', import.meta.url));
    const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
    const unregistered: string[] = [];
    for (const statement of source.statements) {
      if (!ts.isVariableStatement(statement) || !statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || !/^FIGMA_(?!TABLES|UNMODELLED_)/.test(declaration.name.text)) continue;
        if (!declaration.initializer || !ts.isCallExpression(declaration.initializer) || declaration.initializer.expression.getText(source) !== 'defineFigmaTable') {
          unregistered.push(declaration.name.text);
        }
      }
    }
    expect(unregistered).toEqual([]);
  });

  it('exports the live registry so a table declared later cannot miss a frozen snapshot', () => {
    const path = fileURLToPath(new URL('../../src/vocabulary/figma.ts', import.meta.url));
    const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
    const declaration = source.statements
      .filter(ts.isVariableStatement)
      .flatMap((statement) => [...statement.declarationList.declarations])
      .find((candidate) => ts.isIdentifier(candidate.name) && candidate.name.text === 'FIGMA_TABLES');

    expect(declaration?.initializer?.getText(source)).toBe('registeredFigmaTables');
  });
});

describe('what the blend table claims about the neutral vocabulary is true of it', () => {
  it('every row marked neutral is one of the neutral 16, and every row not marked is not', () => {
    for (const [canonical, row] of Object.entries(FIGMA_BLEND_MODES)) {
      expect(isNeutralBlendMode(canonical), `${canonical}.neutral`).toBe(row.neutral);
    }
  });

  it('every one of the neutral 16 has a row, so no mode can be forgotten', () => {
    for (const mode of NEUTRAL_BLEND_MODES) {
      expect(Object.keys(FIGMA_BLEND_MODES)).toContain(mode);
    }
  });

  it("reads figma's default container blend as normal, matching the .fig importer", () => {
    // The disagreement CRY-168 exists to end, pinned at the table.
    expect(readFigmaBlendMode('PASS_THROUGH')).toBe('normal');
    // …and NORMAL is what a normal blend writes back as, not PASS_THROUGH.
    expect(FIGMA_BLEND_MODES.normal.figma).toBe('NORMAL');
  });

  it('names the two modes only Crystal carries rather than leaving them out', () => {
    for (const canonical of ['linear-dodge', 'linear-burn'] as const) {
      expect(FIGMA_BLEND_MODES[canonical].neutral).toBe(false);
      expect(FIGMA_BLEND_MODES[canonical].note).toContain('importer');
    }
  });
});

describe('the scale-mode table carries both readings of one decision', () => {
  it('names a real capability for every scale-mode decision', () => {
    const methods = new Set(CAPABILITIES.map((row) => row.method));
    for (const [mode, row] of Object.entries(FIGMA_IMAGE_SCALE_MODES)) {
      expect(methods.has(row.capability), `${mode} → ${row.capability}`).toBe(true);
    }
  });

  it('every neutral scale mode has a row and a CSS object-fit reading', () => {
    for (const mode of IMAGE_SCALE_MODES) {
      const row = FIGMA_IMAGE_SCALE_MODES[mode];
      expect(row, mode).toBeDefined();
      expect(isImageFit(row.fit), `${mode}.fit`).toBe(true);
    }
  });

  it("figma's FILL is cover, not a stretch — the clash this table exists to state once", () => {
    expect(FIGMA_IMAGE_SCALE_MODES.fill.fit).toBe('cover');
    expect(FIGMA_IMAGE_SCALE_MODES.fit.fit).toBe('contain');
  });

  it('no two rows claim the same fit, so the reverse reading loses nothing', () => {
    // `figmaScaleModeForFit` inverts the `fit` column into a Map. A duplicate fit
    // would not throw — the second row would simply win and the first become
    // unreachable — so the injectivity the inversion assumes is asserted here
    // rather than left to be discovered as a wrong image mode on a canvas.
    const fits = Object.values(FIGMA_IMAGE_SCALE_MODES).map((row) => row.fit);
    expect(new Set(fits).size).toBe(fits.length);
  });

  it('reads every fit back to the mode that produces it, and refuses the one figma cannot', () => {
    for (const mode of IMAGE_SCALE_MODES) {
      expect(figmaScaleModeForFit(FIGMA_IMAGE_SCALE_MODES[mode].fit), mode).toBe(mode);
    }
    // CSS `fill` is a STRETCH. Figma's four modes cannot express one, so there is
    // no row and the caller refuses instead of guessing.
    expect(figmaScaleModeForFit('fill')).toBeUndefined();
  });
});

describe('the flex-primary table records the two Figma directions separately', () => {
  it('reads legacy .fig SPACE_EVENLY as space-between without making neutral space-evenly writable', () => {
    expect(readFigmaFlexPrimaryAlign('SPACE_EVENLY')).toBe('space-between');
    expect(FIGMA_FLEX_PRIMARY_ALIGNS['space-evenly'].figma).toBeNull();
  });
});

describe('the paint-kind table and the capability registry agree', () => {
  const methods = new Set(CAPABILITIES.map((row) => row.method));

  it('every capability the table names is a row the registry carries', () => {
    for (const [kind, row] of Object.entries(FIGMA_PAINT_KINDS)) {
      if (row.capability === null) continue;
      expect(methods.has(row.capability), `${kind} → ${row.capability}`).toBe(true);
    }
  });

  it('a paint kind carries a capability exactly when the neutral model has a member for it', () => {
    // Both halves, because each catches a different lie: a neutral kind with no
    // capability is the CRY-171 defect (a refusal nothing can look up), and a
    // non-neutral kind WITH one claims registry surface that describes nothing.
    for (const [kind, row] of Object.entries(FIGMA_PAINT_KINDS)) {
      expect(row.capability !== null, `${kind}: neutral=${row.neutral}`).toBe(row.neutral);
    }
  });

  it('a radial gradient is refused on figma, and the registry says so in the same words', () => {
    const capability = FIGMA_PAINT_KINDS['radial-gradient'].capability;
    expect(capability).toBe('node.radialGradientFill');
    const row = CAPABILITIES.find((candidate) => candidate.method === capability);
    expect(row?.hosts.figma).toBe('unavailable');
  });

  it('every paint kind figma can carry has a row, and every row is reachable', () => {
    // The paint-kind cases below and in the agreement suite are written out one by
    // one, so a row added without a case would go unasked. This counts instead:
    // every spelling the table declares must read back to its own row.
    for (const [kind, row] of Object.entries(FIGMA_PAINT_KINDS)) {
      expect(readFigmaPaintKind(row.figma), row.figma).toBe(kind);
    }
    expect(Object.keys(FIGMA_PAINT_KINDS).length).toBe(7);
  });

  it('reads the three gradient shapes figma has, and names the two the neutral model lacks', () => {
    expect(readFigmaPaintKind('GRADIENT_RADIAL')).toBe('radial-gradient');
    expect(readFigmaPaintKind('GRADIENT_ANGULAR')).toBe('angular-gradient');
    expect(readFigmaPaintKind('GRADIENT_DIAMOND')).toBe('diamond-gradient');
    expect(FIGMA_PAINT_KINDS['angular-gradient'].neutral).toBe(false);
    expect(FIGMA_PAINT_KINDS['diamond-gradient'].neutral).toBe(false);
  });
});

describe('the gradient-transform reshape', () => {
  const rows = [
    [1, 2, 3],
    [4, 5, 6],
  ] as const;

  it('flattens row-major and back without moving a number', () => {
    expect(figmaAffineToFlat6(rows)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(flat6ToFigmaAffine([1, 2, 3, 4, 5, 6])).toEqual(rows);
    expect(figmaAffineToFlat6(flat6ToFigmaAffine([9, 8, 7, 6, 5, 4]))).toEqual([9, 8, 7, 6, 5, 4]);
  });
});

describe('vocabulary neither side models', () => {
  it('names it rather than leaving it out', () => {
    // A concept absent from every table reads as "nobody thought about it"; a
    // concept named here reads as "both sides looked and neither has a word".
    expect([...FIGMA_UNMODELLED_VOCABULARY.keys()]).toContain('strokeJoin');
    for (const [concept, reason] of FIGMA_UNMODELLED_VOCABULARY) {
      expect(reason.length, concept).toBeGreaterThan(20);
    }
  });

  it('does not claim a concept a table already reads', () => {
    const claimed = new Set(FIGMA_TABLES.flatMap(([, table]) => figmaSpellings(table)));
    for (const concept of FIGMA_UNMODELLED_VOCABULARY.keys()) {
      expect(claimed.has(concept), concept).toBe(false);
    }
  });
});

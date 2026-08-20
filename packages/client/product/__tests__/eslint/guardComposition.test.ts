/**
 * This package composes two guards, and neither has switched the other off.
 *
 * `@repo/eslint-config` proves the mechanism against synthesised configs. This
 * proves the RESULT against the config this package actually lints with — the
 * real `eslint.config.js`, the real file lists, in the real order they are
 * written in. The two are not the same claim: the mechanism could be sound and
 * this file could still compose the guards over the wrong paths, or a third
 * block added later could take a rule back.
 *
 * It matters here more than anywhere because of what was nearly lost. Flat
 * config REPLACES a rule's options rather than merging them, and until this
 * ticket both guards wrote core's `no-restricted-syntax`. Adding the second one
 * to this package would have left the canonical-transform guard inert — the one
 * rule standing between this repo and a second hand-rolled node-transform
 * converter, which agrees with the canonical one on every rectangle and
 * disagrees only once a node is sheared. Silently. Which is the whole reason
 * that guard is a lint rule instead of a test.
 *
 * `lintText` is given a path rather than a file: nothing is written, and the
 * fixture can name a guarded path without a probe file living in `src/`.
 */

import { describe, expect, it } from 'vitest';
import { ESLint } from 'eslint';

/** A file inside this package's transform-guarded list. */
const TRANSFORM_GUARDED_PATH = 'src/features/editor/core/accessibility/SpatialMirrorDom.ts';

/** A file inside this package's prototype-guarded list. */
const PROTOTYPE_GUARDED_PATH = 'src/features/canvas-sync/fixture.ts';

/** Builds a matrix from an angle by hand — what `transformAffine` exists to prevent. */
const HAND_ROLLED_MATRIX = `
  export const rotate = (degrees: number): [number, number] => {
    const radians = (degrees * Math.PI) / 180;
    return [Math.cos(radians), Math.sin(radians)];
  };
`;

/** A shear written in CSS's named operation, which needs no `Math.*` at all. */
const NAMED_SHEAR = `
  declare const angle: number;
  export const css = \`skewX(\${angle}deg)\`;
`;

/** A table keyed by `string` — a key the far side of a pairing chose. */
const PROTOTYPE_LOOKUP = `
  const TABLE: Record<string, number> = { a: 1 };
  export { TABLE };
`;

const eslint = new ESLint({ cwd: process.cwd() });

/** The rule ids this package's own config reports for `code` at `filePath`. */
const rulesReportedFor = async (code: string, filePath: string): Promise<string[]> => {
  const [result] = await eslint.lintText(code, { filePath, warnIgnored: false });
  return [...new Set((result?.messages ?? []).map((message) => message.ruleId ?? '<fatal>'))];
};

describe("this package's own eslint config", () => {
  it('still reports a hand-rolled matrix in a transform-guarded file', async () => {
    expect(await rulesReportedFor(HAND_ROLLED_MATRIX, TRANSFORM_GUARDED_PATH)).toContain(
      'no-restricted-properties',
    );
  });

  it('still reports a named shear in a transform-guarded file', async () => {
    // The half that lives on a RESTRICTED-SYNTAX rule, and therefore the half
    // the collision would have taken. The trigonometry half above sits on
    // `no-restricted-properties` and would have survived it, so a test that
    // checked only that one would have reported the guard healthy while its
    // sibling was gone.
    expect(await rulesReportedFor(NAMED_SHEAR, TRANSFORM_GUARDED_PATH)).toContain(
      'canonical-transform/restricted-syntax',
    );
  });

  it('reports a string-keyed lookup table in the canvas-sync feature', async () => {
    expect(await rulesReportedFor(PROTOTYPE_LOOKUP, PROTOTYPE_GUARDED_PATH)).toContain(
      'prototype-chain/restricted-syntax',
    );
  });

  it('reports nothing from the guarded sources themselves', async () => {
    // This assertion is the guards' TEETH in this package, and it is here rather
    // than in the `lint` script for a reason worth stating. `eslint-plugin-only-warn`
    // patches `Linter.prototype.verify` when it loads, so every rule arrives as a
    // warning whatever severity its config declares; the packages that still fail
    // on one do it with `--max-warnings 0`, and this package's `lint` is a bare
    // `eslint .` because it carries 90 pre-existing warnings nobody has swept. So
    // a guard composed here would report into a run that always exits 0.
    //
    // The file lists may GROW. This is what makes them unable to shrink quietly.
    const results = await eslint.lintFiles([
      'src/features/canvas-sync/**/*.ts',
      TRANSFORM_GUARDED_PATH,
    ]);
    const offences = results.flatMap((result) =>
      result.messages
        .filter(
          (message) =>
            message.ruleId === 'no-restricted-properties' ||
            (message.ruleId ?? '').endsWith('/restricted-syntax'),
        )
        .map((message) => `${result.filePath}:${message.line} ${message.ruleId}`),
    );

    expect(offences).toEqual([]);
  });

  it('leaves the same table alone outside the prototype guard\'s list', async () => {
    // The scope is a decision, so it is asserted rather than assumed: 38 sites
    // in this package match the rule and 6 of them are in the guarded feature.
    // A list that had quietly grown to the whole tree would turn every one of
    // the other 32 into a build failure for whoever next touched them.
    expect(await rulesReportedFor(PROTOTYPE_LOOKUP, 'src/features/variables/fixture.ts')).toEqual([]);
  });
});

/**
 * The canonical-transform guard: `transformAffine` is the only place a node
 * transform becomes a matrix, and a transform that leaves as TEXT leaves as
 * `matrix()`.
 *
 * That is a claim about the SHAPE of the code, not about any value, so no test
 * over inputs and outputs can hold it. A second, hand-rolled converter agrees
 * with the canonical one on every rectangle and only diverges once a node is
 * sheared — silently, with no error and no exception, because a wrong matrix is
 * still a matrix. Exactly that happened repeatedly while this model was being
 * built (`svg-export/serialize.ts` grew a private converter; four call sites
 * dropped `skew` into a default parameter; the renderer carried four more
 * copies). Every one was found by reading, not by a failing test.
 *
 * It lives HERE, in the shared config, rather than in a per-package test that
 * reads its own source, for three reasons:
 *
 *   1. the rule is repo-wide but its enforcement was per-package, and the two
 *      copies had already begun to diverge — one enforced three rules, its
 *      duplicate enforced one, and both carried the same 35 lines of comment
 *      stripping and signature finding;
 *   2. a source-reading test can only prove a NAME appears, never that a value
 *      is used, so it could not have caught a parameter that was accepted and
 *      then ignored;
 *   3. an editor shows a lint error while the wrong line is being typed, which
 *      is where this class of mistake is cheapest to stop.
 *
 * What it deliberately does NOT cover: the ARITY argument for a missing default
 * parameter. ESLint can ban a default; it cannot assert the parameter still
 * exists. That half is a two-line `*.types.test.ts` per entry point, checked by
 * the compiler — see `geometry/transform.types.test.ts`.
 */

import { restrictedSyntaxUnder } from "./restricted-syntax.js";

/**
 * The rule id this guard restricts syntax under.
 *
 * Its own, rather than core's `no-restricted-syntax`, because flat config
 * REPLACES a rule's options and a sibling guard writing the same id in the same
 * package would switch this one off without saying so. `restricted-syntax.js`
 * carries the whole argument.
 */
export const TRANSFORM_GUARD_NAMESPACE = "canonical-transform";

/**
 * Any of these means a function is deriving a matrix from an angle by hand.
 * `PI` is included on purpose: `(deg * Math.PI) / 180` is the first line of
 * every hand-rolled converter, and catching it catches the copy before its
 * `cos`/`sin` are even written. The inverse functions are here because a matrix
 * can also be built by SOLVING for angles (an SVD-style `rotate·scale·rotate`
 * decomposition reaches for `acos`), not only by evaluating them.
 *
 * `Math.hypot` and `Math.sqrt` are deliberately absent: they measure a length,
 * which a guarded file may legitimately do.
 */
const TRIGONOMETRY = [
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "atan2",
  "sinh",
  "cosh",
  "tanh",
  "PI",
];

const CANONICAL_CONVERTER_MESSAGE =
  "This builds a transform from an angle itself instead of calling " +
  "`transformAffine`. A second converter agrees with the canonical one on every " +
  "rectangle and silently disagrees on a sheared node — no error, no exception, " +
  "just wrong geometry.";

const MATH_ALIAS_MESSAGE =
  "Aliasing `Math` in a file guarded against hand-rolled transforms puts the " +
  "trigonometry back under another name. Call `transformAffine`.";

/**
 * SVG's and CSS's two named shear operations, which take an angle and need no
 * `Math.*` at all — so they slip past the trigonometry rule entirely. The naive
 * `skewX(k)` is WRONG for this model: it builds the Y axis as `(tan k, 1)`,
 * which is not a unit vector, whereas the engine's shear builds `(sin k, cos k)`,
 * which is. The two agree in DIRECTION and disagree in LENGTH, so the shape
 * shears by the right angle and the wrong amount, drawn with no error. The
 * faithful named form needs a `scale(1, cos k)` alongside it — and needing that
 * `cos` is the tell that named operations are the wrong tool.
 *
 * Matched as source TEXT as well as as a call, because in both the SVG exporter
 * and the CSS mirror the operation is assembled into a string, where no call
 * expression exists to match.
 */
const NAMED_SHEAR_MESSAGE =
  "This encodes a shear in SVG/CSS named operations. Bare `skewX(k)` builds a " +
  "NON-UNIT Y axis — a shear of the wrong size, drawn with no error — and the " +
  "faithful named form needs a compensating `scale(1, cos k)`, which the " +
  "trigonometry rule then rejects. Emit `transformAffine`'s matrix instead: " +
  "CSS Transforms Level 1 serializes a resolved transform as exactly one " +
  "`matrix()`, so it is both the simpler and the normative form.";

const NAMED_SHEAR_SELECTORS = [
  "CallExpression[callee.name=/^skew[XY]$/]",
  "Literal[value=/skew[XY]\\s*\\(/]",
  "TemplateElement[value.raw=/skew[XY]\\s*\\(/]",
];

/**
 * A flat-config block guarding `files` — paths relative to the package root, in
 * the usual glob form — against both hand-rolled matrices and named shears.
 *
 * The list is the package's, because only the package knows which of its files
 * handle node transforms. It may GROW as a file becomes trig-free; it must never
 * shrink, because a file leaving it means the migration regressed.
 *
 * @param {string[]} files
 * @returns {import("eslint").Linter.Config}
 */
export function canonicalTransformGuard(files) {
  const syntax = restrictedSyntaxUnder(TRANSFORM_GUARD_NAMESPACE, [
    {
      selector: "VariableDeclarator[init.name='Math']",
      message: MATH_ALIAS_MESSAGE,
    },
    ...NAMED_SHEAR_SELECTORS.map((selector) => ({
      selector,
      message: NAMED_SHEAR_MESSAGE,
    })),
  ]);

  return {
    files,
    plugins: syntax.plugins,
    rules: {
      // `no-restricted-properties` stays on the CORE id, and that is safe only
      // while this guard is its one writer in the repo. A second guard needing
      // it takes a namespace exactly as the syntax half did above — otherwise
      // the two collapse into whichever config block ESLint reads last. The
      // composition test in `__tests__/` is what would catch it: it lints one
      // file under every guard at once and expects each shape to be reported.
      "no-restricted-properties": [
        "error",
        ...TRIGONOMETRY.map((property) => ({
          object: "Math",
          property,
          message: CANONICAL_CONVERTER_MESSAGE,
        })),
      ],
      ...syntax.rules,
    },
  };
}

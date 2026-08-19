import { expect } from '@wdio/globals';

import type { LayerPath } from '../../../harness/editor/layers.ts';
import {
  TOKENS_FIXTURE,
  TOKEN_TYPES,
  authorToken,
  createTokenSet,
  prepareTokensScenario,
  readTokenApplyOffer,
  runTokensCase,
  selectNode,
  type TokenApplyPath,
  type TokenSpec,
  type TokenType,
} from './_tokensTestKit.ts';

/**
 * What each Token type OFFERS — the shape of the "Apply to…" menu, not the
 * result of applying anything.
 *
 * A dedicated type earns its existence by NARROWING. That `spacing` reaches a
 * padding proves nothing: `dimension` reaches it too. What `spacing` is FOR is
 * that it does NOT offer Width. So the discriminating observation is the offer
 * itself, and this file never applies a Token — a case that landed a value
 * somewhere would be re-proving what the umbrella already proves.
 *
 * The same split is how the rest of the ecosystem draws it. Tokens Studio calls
 * `borderWidth` / `borderRadius` / `spacing` / `sizing` unofficial types that
 * transform into `Dimension`, and Penpot says Dimension "is used for the same
 * values as radius, sizing, and spacing, as well as x and y positioning". The
 * narrow types are refinements of an umbrella, and a refinement that offers
 * everything is broken even when every apply works.
 *
 * ## What the offer is, exactly
 *
 * The menu does not offer a type's declared properties. It offers the ones the
 * SELECTED SHAPE has: the type's `appliesTo` intersected with the targets that
 * shape makes available. A rectangle carries no text, so a `dimension` Token
 * offers it no Font Size — which is why every case below names its shape and
 * says what that shape brings.
 *
 * ## Two vocabularies
 *
 * A row's LABEL is not a target name. "Fill" is `fill.paint`; two solid fills
 * on one shape become "Fill 1" and "Fill 2" so the designer can tell the slots
 * apart; a shadow's blur is "Shadow Blur". `dimension` and `number` — the two
 * umbrellas, and the only ones with enough properties to need it — group theirs
 * under Sizing / Spacing / Border radius / Stroke width, and this file says a
 * grouped entry as `['Sizing', 'Width']`.
 *
 * Sequence is deliberately NOT asserted: the claim is "exactly these and
 * nothing more", so the offers are compared as sets. What survives is the
 * grouping, because a grouped entry carries the submenu it sits in.
 */

/** The Set every Token here is written into. Its name is not under test. */
const TOKEN_SET = 'Core';

/** How a grouped entry is written when offers are compared. */
const MENU_PATH_SEPARATOR = ' > ';

/**
 * A target this type must refuse, and the umbrella that reaches it on the very
 * same shape.
 *
 * Naming the umbrella is what stops the negative from being vacuous: "spacing
 * does not offer Width" is also true of a shape with no width at all. The case
 * reads the umbrella's offer on that shape, sees Width in it, and only then
 * holds the narrow type to refusing it.
 */
interface RefusedTarget {
  /** The menu label the narrow type must not offer, at any depth. */
  readonly target: string;
  /** The umbrella Token whose offer on this shape does contain it. */
  readonly umbrella: TokenType;
}

interface TypeScopeCase {
  /** Catalogue id — see `specs/README.md`. */
  readonly id: string;
  /** The product rule, as the test reports it. */
  readonly rule: string;
  /**
   * The Token to write. Its VALUE is irrelevant here: the offer follows the
   * type, so every value below is only whatever that type is legally written
   * with.
   */
  readonly token: TokenSpec;
  /** The shape whose properties the offer is read against. */
  readonly node: LayerPath;
  /** Exactly what the menu must offer: `appliesTo` met by that shape. */
  readonly offers: readonly TokenApplyPath[];
  /** For a narrowing type, the target that says what the narrowing is worth. */
  readonly refuses?: RefusedTarget;
}

/**
 * One case per registered type, in registry order.
 *
 * Typed rather than inferred so a type added to the registry — and therefore to
 * the kit's catalog — fails to compile until it is answered here. A type with
 * no scope case is a type nobody has said the boundary of.
 */
const CASES: Record<TokenType, TypeScopeCase> = {
  // Rectangle carries two solid fills and one solid stroke, so it has three
  // paint slots and no shadow. Two fills share one label, so the menu numbers
  // them — the offer is per SLOT, not per kind.
  color: {
    id: 'TOK-SCOPE-001',
    rule: 'a Color Token offers every paint slot on the shape, and no opacity',
    token: { type: 'color', path: 'scope.color', value: '#FF00FF' },
    node: [TOKENS_FIXTURE.rectangle],
    offers: [['Fill 1'], ['Fill 2'], ['Stroke']],
  },

  // The widest umbrella, on the shape that carries the most kinds of length:
  // Auto Frame has auto-layout (gap + four paddings), a size, corners and a
  // position. `number` adds what `dimension` refuses — rotation and the
  // opacities — and those arrive as plain rows beneath the grouped ones.
  number: {
    id: 'TOK-SCOPE-002',
    rule: 'a Number Token offers every numeric property of the frame, grouped so the list stays readable',
    token: { type: 'number', path: 'scope.number', value: '2' },
    node: [TOKENS_FIXTURE.autoFrame],
    offers: [
      ['Sizing', 'All'],
      ['Sizing', 'Width'],
      ['Sizing', 'Height'],
      ['Spacing', 'All'],
      ['Spacing', 'Gap'],
      ['Spacing', 'Horizontal'],
      ['Spacing', 'Vertical'],
      ['Spacing', 'Top'],
      ['Spacing', 'Right'],
      ['Spacing', 'Bottom'],
      ['Spacing', 'Left'],
      ['Border radius', 'All'],
      ['Border radius', 'Top Left'],
      ['Border radius', 'Top Right'],
      ['Border radius', 'Bottom Right'],
      ['Border radius', 'Bottom Left'],
      ['X'],
      ['Y'],
      ['Rotation'],
      ['Fill Opacity'],
      ['Opacity'],
    ],
  },

  // The same frame, one type down. Dimension is lengths: it keeps every grouped
  // entry `number` has and drops the three that are not lengths — rotation is
  // an angle, and an opacity is a ratio.
  dimension: {
    id: 'TOK-SCOPE-003',
    rule: 'a Dimension Token offers every length on the frame, and neither rotation nor opacity',
    token: { type: 'dimension', path: 'scope.dimension', value: '16' },
    node: [TOKENS_FIXTURE.autoFrame],
    offers: [
      ['Sizing', 'All'],
      ['Sizing', 'Width'],
      ['Sizing', 'Height'],
      ['Spacing', 'All'],
      ['Spacing', 'Gap'],
      ['Spacing', 'Horizontal'],
      ['Spacing', 'Vertical'],
      ['Spacing', 'Top'],
      ['Spacing', 'Right'],
      ['Spacing', 'Bottom'],
      ['Spacing', 'Left'],
      ['Border radius', 'All'],
      ['Border radius', 'Top Left'],
      ['Border radius', 'Top Right'],
      ['Border radius', 'Bottom Right'],
      ['Border radius', 'Bottom Left'],
      ['X'],
      ['Y'],
    ],
  },

  // Rectangle has four things that take a ratio: each fill's opacity, the
  // stroke's, and the layer's own. It also has a width, which is exactly what
  // an opacity must never be written into.
  opacity: {
    id: 'TOK-SCOPE-004',
    rule: 'an Opacity Token offers the layer and every paint slot its own opacity, and refuses the width',
    token: { type: 'opacity', path: 'scope.opacity', value: '0.5' },
    node: [TOKENS_FIXTURE.rectangle],
    offers: [
      ['Fill 1 Opacity'],
      ['Fill 2 Opacity'],
      ['Stroke Opacity'],
      ['Opacity'],
    ],
    refuses: { target: 'Width', umbrella: 'dimension' },
  },

  // Auto Item A is the one shape laid out BY a parent, so it is the only one
  // whose minimum and maximum sizes exist at all. Sizing is size and nothing
  // else — the item sits at a position it must not be allowed to redefine.
  sizing: {
    id: 'TOK-SCOPE-005',
    rule: 'a Sizing Token offers the size and its bounds on a laid-out item, and refuses the position',
    token: { type: 'sizing', path: 'scope.sizing', value: '120' },
    node: [TOKENS_FIXTURE.autoFrame, TOKENS_FIXTURE.autoItemA],
    offers: [
      ['Width'],
      ['Height'],
      ['Minimum Width'],
      ['Maximum Width'],
      ['Minimum Height'],
      ['Maximum Height'],
    ],
    refuses: { target: 'X', umbrella: 'dimension' },
  },

  // The headline of this file. Spacing is the gaps BETWEEN and AROUND things —
  // the frame's gap, its four paddings, and where the frame itself sits. Its
  // whole reason to exist is that clicking it can never resize anything, and
  // the frame it is read on has a width for it to refuse.
  spacing: {
    id: 'TOK-SCOPE-006',
    rule: 'a Spacing Token offers the gaps and the position of the frame, and refuses its width',
    token: { type: 'spacing', path: 'scope.spacing', value: '24' },
    node: [TOKENS_FIXTURE.autoFrame],
    offers: [
      ['Gap'],
      ['Padding Top'],
      ['Padding Right'],
      ['Padding Bottom'],
      ['Padding Left'],
      ['X'],
      ['Y'],
    ],
    refuses: { target: 'Width', umbrella: 'dimension' },
  },

  // Every rectangle carries corners: the shared one plus the four it can be
  // broken into. A radius is a length like a width is, which is the confusion
  // the type exists to remove.
  borderRadius: {
    id: 'TOK-SCOPE-007',
    rule: 'a Border radius Token offers the shared corner and the four corners, and refuses the width',
    token: { type: 'borderRadius', path: 'scope.borderRadius', value: '8' },
    node: [TOKENS_FIXTURE.rectangle],
    offers: [
      ['All'],
      ['Top Left'],
      ['Top Right'],
      ['Bottom Right'],
      ['Bottom Left'],
    ],
    refuses: { target: 'Width', umbrella: 'dimension' },
  },

  // Rectangle has exactly one stroke, so there is one width to thicken. "Stroke
  // Width" and "Width" are two different lengths on the same shape, and this is
  // the type that means only the first of them.
  strokeWidth: {
    id: 'TOK-SCOPE-008',
    rule: "a Stroke width Token offers the stroke's own width, and refuses the shape's",
    token: { type: 'strokeWidth', path: 'scope.strokeWidth', value: '4' },
    node: [TOKENS_FIXTURE.rectangle],
    offers: [['Stroke Width']],
    refuses: { target: 'Width', umbrella: 'dimension' },
  },

  // Text carries nine typographic properties, five of which are lengths. A font
  // size names one of them, and Line Height is the neighbour it is most easily
  // confused with — same units, same field shape, different meaning.
  fontSize: {
    id: 'TOK-SCOPE-009',
    rule: 'a Font size Token offers the font size alone, and refuses the line height',
    token: { type: 'fontSize', path: 'scope.fontSize', value: '32' },
    node: [TOKENS_FIXTURE.text],
    offers: [['Font Size']],
    refuses: { target: 'Line Height', umbrella: 'dimension' },
  },

  letterSpacing: {
    id: 'TOK-SCOPE-010',
    rule: 'a Letter spacing Token offers the letter spacing alone, and refuses the font size',
    token: {
      type: 'letterSpacing',
      path: 'scope.letterSpacing',
      value: '1',
    },
    node: [TOKENS_FIXTURE.text],
    offers: [['Letter Spacing']],
    refuses: { target: 'Font Size', umbrella: 'dimension' },
  },

  // The one text property that is a name rather than a measurement: nothing
  // else on the shape could take it, so its offer is one row on its own.
  fontFamily: {
    id: 'TOK-SCOPE-011',
    rule: 'a Font family Token offers the font family alone',
    token: { type: 'fontFamily', path: 'scope.fontFamily', value: 'Inter' },
    node: [TOKENS_FIXTURE.text],
    offers: [['Font Family']],
  },

  // A weight is a bare number, so `number` reaches it — and reaches the font
  // size beside it. This type is the half of that which means weight.
  fontWeight: {
    id: 'TOK-SCOPE-012',
    rule: 'a Font weight Token offers the font weight alone, and refuses the font size',
    token: { type: 'fontWeight', path: 'scope.fontWeight', value: '700' },
    node: [TOKENS_FIXTURE.text],
    offers: [['Font Weight']],
    refuses: { target: 'Font Size', umbrella: 'number' },
  },

  textCase: {
    id: 'TOK-SCOPE-013',
    rule: 'a Text case Token offers the text case alone',
    token: { type: 'textCase', path: 'scope.textCase', value: 'upper' },
    node: [TOKENS_FIXTURE.text],
    offers: [['Text Case']],
  },

  textDecoration: {
    id: 'TOK-SCOPE-014',
    rule: 'a Text decoration Token offers the text decoration alone',
    token: {
      type: 'textDecoration',
      path: 'scope.textDecoration',
      value: 'underline',
    },
    node: [TOKENS_FIXTURE.text],
    offers: [['Text Decoration']],
  },

  // The three composites below are applied WHOLE — a Typography Token is the
  // text style, not one of its fields — so there is nothing to choose between
  // and the menu offers no target at all. Left-clicking is the entire gesture,
  // and `tokens.apply-defaults` is where that lands. Asserted here rather than
  // left unsaid, because "offers nothing" is a claim about the boundary of the
  // type exactly like the rows above are, and a composite that started offering
  // its parts individually would be a different product.
  typography: {
    id: 'TOK-SCOPE-015',
    rule: 'a Typography Token offers no single property to choose — it is applied whole',
    token: {
      type: 'typography',
      path: 'scope.typography',
      value: { fontSize: '32' },
    },
    node: [TOKENS_FIXTURE.text],
    offers: [],
  },

  shadow: {
    id: 'TOK-SCOPE-016',
    rule: 'a Shadow Token offers no single property to choose — it is applied whole',
    token: { type: 'shadow', path: 'scope.shadow', value: { blur: '12' } },
    node: [TOKENS_FIXTURE.shadowed],
    offers: [],
  },

  stroke: {
    id: 'TOK-SCOPE-017',
    rule: 'a Stroke Token offers no single property to choose — it is applied whole',
    token: { type: 'stroke', path: 'scope.stroke', value: { width: '4' } },
    node: [TOKENS_FIXTURE.rectangle],
    offers: [],
  },
};

/** An offer as comparable lines, so a failure reads as two menus side by side. */
function menuLines(offer: readonly TokenApplyPath[]): readonly string[] {
  return offer.map((path) => path.join(MENU_PATH_SEPARATOR)).sort();
}

/** Whether the offer reaches one target, at the top level or inside a group. */
function offersTarget(
  offer: readonly TokenApplyPath[],
  target: string,
): boolean {
  return offer.some((path) => path[path.length - 1] === target);
}

describe('editor tokens — what each type offers', () => {
  /**
   * The scene, the Set and all seventeen Tokens, once.
   *
   * Nothing is applied by any case here, so nothing a case does can reach the
   * next one — one prepared state serves the whole file. Authoring happens
   * before any shape is chosen because the Token form asks for a `Name` and a
   * `Value`, and an inspector showing a selected shape offers fields of its own
   * that answer to the same words.
   */
  before(async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensScenario(harness);
      await createTokenSet(harness, TOKEN_SET);
      for (const type of TOKEN_TYPES) {
        await authorToken(harness, CASES[type].token);
      }
    });
  });

  for (const type of TOKEN_TYPES) {
    const scopeCase = CASES[type];

    it(`${scopeCase.id} — ${scopeCase.rule}`, async () => {
      await runTokensCase(async (harness) => {
        await selectNode(harness, scopeCase.node);

        const offer = await readTokenApplyOffer(harness, scopeCase.token.path);
        expect(menuLines(offer)).toEqual(menuLines(scopeCase.offers));

        const refused = scopeCase.refuses;
        if (refused === undefined) return;

        // The same shape, asked with the umbrella Token: it is offered the
        // property, which is what makes the refusal above a decision about the
        // TYPE rather than an accident of the shape.
        const umbrella = await readTokenApplyOffer(
          harness,
          CASES[refused.umbrella].token.path,
        );
        expect(offersTarget(umbrella, refused.target)).toBe(true);
        expect(offersTarget(offer, refused.target)).toBe(false);
      });
    });
  }
});

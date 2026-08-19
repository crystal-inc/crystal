import { expect } from '@wdio/globals';

import { waitForUniqueByAccessibleName } from '../../../harness/core/accessibility/element.ts';
import {
  TOKENS_LIBRARY_SETS,
  TOKEN_TYPES,
  TOKEN_TYPE_LABEL,
  createTokenSet,
  authorToken,
  libraryTokenOfType,
  libraryTokenSpec,
  prepareTokensScenario,
  readTokenChipLines,
  runTokensCase,
  type TokensLibraryEntry,
} from './_tokensTestKit.ts';

/**
 * Writing the vocabulary: founding a Token Set, and writing a Token of every
 * registered type through the real modal.
 *
 * This is the one file whose subject is AUTHORING, and the only one that pays
 * for it. Every other Tokens spec opens on the `tokens-library` scenario, where
 * a Set and a Token of each type are already in the document, so a spec about
 * applying can fail about applying. Before that split, each of them wrote its
 * own vocabulary in `before()` — which meant a broken modal failed five files
 * at a step none of them was about, and cost enough that two WebDriver sessions
 * died inside the hook.
 *
 * So this file takes the empty `tokens` scenario, which seeds the four subject
 * nodes and NO Sets and NO Tokens, and does the writing in the `it(...)`s
 * because the writing is the behaviour under test.
 *
 * ## What each type case claims
 *
 * That the type is not a dead entry in the catalogue: its `+` opens a form, the
 * form accepts a value of the shape the registry declares for it, saving puts a
 * chip in the panel at the dotted path that was typed, and the Token the panel
 * now holds CARRIES THE VALUE IT WAS GIVEN. That last reading is the chip's own
 * tooltip, which is where the panel publishes a Token's account of itself — a
 * type whose form stored nothing, or stored somebody else's field, would still
 * put a chip in the tree.
 *
 * The values are the ones the `tokens-library` scenario seeds, taken from the
 * same mirror. Writing by hand exactly what the fixture writes by fiat is a
 * cross-check both ways: a seeded value no designer could author would fail
 * here, and a type whose modal drifted from its seed would too.
 *
 * ## The cases share one prepared panel
 *
 * The scenario is prepared once, in `before()`, and TOK-AUTH-001 founds the Set
 * the seventeen type cases then write into — a Set is where a Token goes, so
 * there is nothing for them to do without it. That is the same sharing every
 * other Tokens spec uses; what is different here is that the shared state is
 * built by a case rather than by the fixture, because building it IS a case.
 */

/** The Set this file founds — named as the library names its enabled Set. */
const TOKEN_SET = TOKENS_LIBRARY_SETS.core.name;

/** How a Set row reports a Set that is on. */
const ENABLED_STATUS = 'Set status: Enabled';

/**
 * The tooltip line on which a Token reports the value it holds — the source for
 * a scalar, every `key: value` for a composite.
 *
 * There is a second line, `Resolved: …`, and this file deliberately does not
 * ask for it: the product publishes it only for a value that NEEDS resolving —
 * a reference or an expression — and every Token written here is a literal. A
 * case that demanded it would be asserting a rule the product does not hold.
 */
const VALUE_LINE_PREFIX = 'Value: ';

/**
 * The catalogue id of the case that writes one type.
 *
 * Derived from registry order rather than written out, so a type added to the
 * registry — and therefore to the kit's catalog — arrives with an id instead of
 * silently taking a neighbour's.
 */
function authoringCaseId(index: number): string {
  return `TOK-AUTH-${String(index + 2).padStart(3, '0')}`;
}

/** Everything the modal was given for this Token — one source, or every part. */
function authoredValues(entry: TokensLibraryEntry): readonly string[] {
  if (entry.parts !== null) return Object.values(entry.parts);
  if (entry.source === null) {
    throw new Error(`Seeded Token ${JSON.stringify(entry.path)} holds nothing`);
  }
  return [entry.source];
}

describe('editor tokens — authoring a Set and every type', () => {
  before(async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensScenario(harness);
    });
  });

  it('TOK-AUTH-001 — founding a Token Set puts it in the panel, switched on', async () => {
    await runTokensCase(async (harness) => {
      // The name IS the whole of a new Set, so this is the `+`, the name, and
      // Enter — the same three moves a designer makes. `createTokenSet` settles
      // on the Set's row appearing, which is also what selects it.
      await createTokenSet(harness, TOKEN_SET);

      // A Set nobody has switched off is on: it is the only Set in the
      // document, so the status control that names `Enabled` is unambiguous
      // here — which is the one moment in a Set's life that it is, because the
      // control names the STATUS and never the SET.
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        ENABLED_STATUS,
      );
    });
  });

  for (const [index, type] of TOKEN_TYPES.entries()) {
    const entry = libraryTokenOfType(type);
    const spec = libraryTokenSpec(entry);

    it(`${authoringCaseId(index)} — a ${TOKEN_TYPE_LABEL[type]} Token can be written through the modal`, async () => {
      await runTokensCase(async (harness) => {
        // Nothing is selected on the canvas throughout this file, which the
        // form requires: its fields are called `Name`, `Value`, `Font size`,
        // `Color` — and so are the inspector's — so authoring beside a
        // selection would be an ambiguity by construction.
        //
        // `authorToken` opens the type's own `+`, types the dotted path whole
        // into Name, writes the value with whichever control the registry says
        // this type is authored with, saves, and settles on the chip appearing
        // at that path.
        await authorToken(harness, spec);

        const lines = await readTokenChipLines(harness, entry.path);
        expect(lines[0]).toBe(entry.path);

        // What the panel says the Token HOLDS. A form that put a chip in the
        // tree while storing nothing, or storing somebody else's field, would
        // pass the lookup above and fail here.
        const valueLine = lines.find((line) =>
          line.startsWith(VALUE_LINE_PREFIX),
        );
        expect(valueLine).toBeDefined();
        // Containment rather than equality, because the store NORMALIZES what
        // it was given: a colour authored as six digits is kept as eight, so
        // the authored text is a fragment of the stored text rather than all of
        // it. A composite reports one `key: value` per field, so every field
        // that was authored has to appear.
        for (const authored of authoredValues(entry)) {
          expect(valueLine).toContain(authored);
        }
      });
    });
  }
});

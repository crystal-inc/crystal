import { expect } from '@wdio/globals';

import {
  waitForAbsentByAccessibleName,
  waitForUniqueByAccessibleName,
} from '../../../harness/core/accessibility/element.ts';
import {
  TOKENS_FIXTURE,
  TOKENS_LIBRARY_SETS,
  TOKEN_TYPES,
  TOKEN_TYPE_LABEL,
  applyToken,
  cancelTokenForm,
  createTokenSet,
  authorToken,
  libraryTokenOfType,
  libraryTokenSpec,
  openNewTokenForm,
  openTokenForm,
  prepareTokensScenario,
  readPropertyValue,
  readTokenBinding,
  readTokenChipLines,
  runTokensCase,
  saveTokenForm,
  selectNode,
  waitForPropertyValue,
  waitForTokenBinding,
  waitForTokenFormAcceptsDraft,
  withTokenSetManager,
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

// ── What the form will not take ─────────────────────────────────────────────

/**
 * The paths the refusal cases reach for.
 *
 * `TAKEN_PATH` is the Number exemplar the type matrix above has already
 * written, which is what makes it taken. The other three are free, and stay
 * free: every refusal case abandons its form rather than committing.
 */
const TAKEN_PATH = libraryTokenOfType('number').path;
const FREE_PATH = 'number.spare';
const UNNAMED_LEAF = 'unnamable';
const UNVALUED_LEAF = 'unvaluable';

/** The Token case 022 writes for itself, and the name it is moved to. */
const USED_PATH = 'consent.width';
const USED_SOURCE = '77';
const RENAMED_PATH = 'consent.measure';

/**
 * How the form asks whether a rename should carry what points at the Token.
 *
 * The count is part of the question, and part of this assertion: one bound
 * Property is one usage, and a row that said "0" or "2" would be describing a
 * document this case did not build.
 */
const CONSENT_ROW = 'Update 1 usages across the workspace';

describe('editor tokens — authoring a Set and every type', () => {
  before(async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensScenario(harness);
    });
  });

  it('TOK-AUTH-001 — founding a Token Set puts it in the panel, switched on', async () => {
    await runTokensCase(async (harness) => {
      // The name IS the whole of a new Set, so this is the `+`, the name, and
      // Enter — the same three moves a designer makes, inside Manage sets.
      // `createTokenSet` settles on the Set's row appearing, and founding it
      // narrows the list to it.
      await createTokenSet(harness, TOKEN_SET);

      // A Set nobody has switched off is on: it is the only Set in the
      // document, so the status control that names `Enabled` is unambiguous
      // here — which is the one moment in a Set's life that it is, because the
      // control names the STATUS and never the SET.
      await withTokenSetManager(harness, async () => {
        await waitForUniqueByAccessibleName(
          harness.target,
          harness.automationProfile,
          ENABLED_STATUS,
        );
      });
    });
  });

  for (const [index, type] of TOKEN_TYPES.entries()) {
    const entry = libraryTokenOfType(type);
    const spec = libraryTokenSpec(entry);

    it(`${authoringCaseId(index)} — a ${TOKEN_TYPE_LABEL[type]} Token can be written through the editor`, async () => {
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

  // ── What the form will NOT take ───────────────────────────────────────────
  //
  // Everything above is the form saying yes. These four are the form saying no,
  // and they belong here for the same reason: writing a Token is this file's
  // subject, and a form that accepts anything is not a form.
  //
  // A refusal is visible as one thing — Save will not commit. The form also
  // states its objection in prose beside the field, but that prose carries no
  // role and no accessible name, so nothing outside the pixels can read it.
  // That is a real gap and is reported as one; what these cases assert is what
  // the designer acts on, which is the button that is not offered.
  //
  // Each of them then shows the refusal is ABOUT the thing it names: one edit
  // to that one field, and the same form takes the same draft. Without that
  // half, a form that never enabled Save at all would pass.

  it('TOK-AUTH-019 — a Token cannot be written onto a path its Set already holds', async () => {
    await runTokensCase(async (harness) => {
      const form = await openNewTokenForm(harness, 'number');
      await (await form.property('Value')).typeValue('7');
      await (await form.property('Name')).typeValue(TAKEN_PATH);

      await waitForTokenFormAcceptsDraft(form, false);

      // …and it is the NAME being refused, not the draft: a path nobody holds
      // makes the very same form commit-able.
      await (await form.property('Name')).typeValue(FREE_PATH);
      await waitForTokenFormAcceptsDraft(form, true);

      await cancelTokenForm(form);

      // Nothing was written, and the path still holds the ONE Token it held —
      // the chip lookup is what says so, since it refuses to answer when two
      // chips claim one path.
      const lines = await readTokenChipLines(harness, TAKEN_PATH);
      expect(lines[0]).toBe(TAKEN_PATH);
    });
  });

  it('TOK-AUTH-020 — a Token cannot be written without a name', async () => {
    await runTokensCase(async (harness) => {
      const form = await openNewTokenForm(harness, 'number');

      // The value first, so the only thing missing is the name.
      await (await form.property('Value')).typeValue('7');
      await waitForTokenFormAcceptsDraft(form, false);

      await (await form.property('Name')).typeValue(`number.${UNNAMED_LEAF}`);
      await waitForTokenFormAcceptsDraft(form, true);

      await cancelTokenForm(form);
      await waitForAbsentByAccessibleName(
        harness.target,
        harness.automationProfile,
        UNNAMED_LEAF,
      );
    });
  });

  it('TOK-AUTH-021 — a Token cannot be written without a value', async () => {
    await runTokensCase(async (harness) => {
      const form = await openNewTokenForm(harness, 'number');

      // A new Token opens holding NOTHING — no zero, no placeholder value —
      // so the name alone is not enough to commit it. That is the point of
      // opening empty: a number nobody chose saves just as cleanly as one
      // somebody did, and reads exactly like it afterwards.
      await (await form.property('Name')).typeValue(`number.${UNVALUED_LEAF}`);
      await waitForTokenFormAcceptsDraft(form, false);

      await (await form.property('Value')).typeValue('7');
      await waitForTokenFormAcceptsDraft(form, true);

      await cancelTokenForm(form);
      await waitForAbsentByAccessibleName(
        harness.target,
        harness.automationProfile,
        UNVALUED_LEAF,
      );
    });
  });

  it('TOK-AUTH-022 — renaming a Token in use asks before it rewrites what points at it', async () => {
    await runTokensCase(async (harness) => {
      // Its own Token rather than one of the seventeen exemplars: this case
      // MOVES what it writes, and the cases above are read by the rest of the
      // suite under the names they were given.
      await authorToken(harness, {
        type: 'dimension',
        path: USED_PATH,
        value: USED_SOURCE,
      });

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, USED_PATH);
      await waitForTokenBinding(harness, 'Width', USED_PATH);
      await waitForPropertyValue(harness, 'Width', USED_SOURCE);

      // The form is addressed as a DIALOG from here on: a layer is selected, so
      // `Name` and `Value` are on screen twice and only the dialog can say
      // which pair is meant.
      const form = await openTokenForm(harness, USED_PATH);

      // Nothing has been changed yet, so there is nothing to consent to.
      await waitForAbsentByAccessibleName(
        harness.target,
        harness.automationProfile,
        CONSENT_ROW,
      );

      await (await form.property('Name')).typeValue(RENAMED_PATH);

      // Renaming a Token that something points at is TWO acts, and the form
      // says so: it will move the Token, and it offers — separately, and by
      // saying how many — to move what points at it. Here the offer is
      // DECLINED, which is the half that proves the question is real: a form
      // that rewrote consumers regardless would show the same row and reach the
      // same end state as one that asked.
      await (await form.property(CONSENT_ROW)).click();
      await saveTokenForm(form);

      // The Token moved…
      const renamed = await readTokenChipLines(harness, RENAMED_PATH);
      expect(renamed[0]).toBe(RENAMED_PATH);

      // …and what pointed at it did not. The layer still asks for the name that
      // is no longer there and still shows what that name last gave it — a
      // break the designer can see, which is exactly what consenting to the
      // rewrite would have avoided.
      expect(await readTokenBinding(harness, 'Width')).toBe(USED_PATH);
      expect(await readPropertyValue(harness, 'Width')).toBe(USED_SOURCE);
    });
  });
});

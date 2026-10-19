import type { Harness } from '../../../harness/index.ts';
import {
  TOKENS_FIXTURE,
  UNBOUND,
  bindColorTokenFromInspector,
  bindTokenFromInspector,
  createTokenFromField,
  detachTokenFromInspector,
  libraryNumberText,
  libraryTokenOfType,
  openInspectorTokenPickerByBrace,
  prepareTokensLibrary,
  readPropertyValue,
  readTokenBinding,
  runTokensCase,
  selectNode,
  waitForPropertyValue,
  waitForTokenBinding,
} from './_tokensTestKit.ts';

/**
 * Binding a Token from the property itself, rather than from the Tokens panel.
 *
 * The readout every other Tokens file reads back — `Token binding: <field>` —
 * is the same control a designer clicks to bind, so these cases open the
 * picker through it and read the result back through it too.
 */

// ── The seeded Tokens these cases bind ──────────────────────────────────────

const SIZING = libraryTokenOfType('sizing').path;
const COLOUR = libraryTokenOfType('color').path;
const TYPOGRAPHY = libraryTokenOfType('typography').path;

// ── Property controls these cases read ──────────────────────────────────────

const WIDTH = 'Width';
const FILL_1_COLOR = 'Fill 1 color';
const TEXT_STYLE = 'Text style';
const FONT_SIZE = 'Size';
const SEARCH_TOKENS = 'Search tokens';

async function expectUnbound(
  harness: Harness,
  field: string,
  because: string,
): Promise<void> {
  const actual = await readTokenBinding(harness, field);
  if (actual !== UNBOUND) {
    throw new Error(`${because}: ${field} is bound to ${actual}`);
  }
}

describe('editor tokens — binding from the inspector', () => {
  /**
   * Every case starts from the untouched library: each one binds something,
   * and a binding left by the previous case would make the next one's
   * "unbound" reading a statement about test order.
   */
  beforeEach(async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensLibrary(harness);
    });
  });

  it("TOK-INSP-001 — clicking the Token trigger beside a field's label opens its picker, and a Token chosen there binds that field", async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await expectUnbound(
        harness,
        WIDTH,
        'the rectangle starts with a hand-written width',
      );

      await bindTokenFromInspector(harness, WIDTH, SIZING);

      await waitForTokenBinding(harness, WIDTH, SIZING);
      await waitForPropertyValue(harness, WIDTH, libraryNumberText(SIZING));
    });
  });

  it('TOK-INSP-002 — Detach in the picker unbinds the field and leaves its value where the Token put it', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await bindTokenFromInspector(harness, WIDTH, SIZING);
      await waitForTokenBinding(harness, WIDTH, SIZING);

      await detachTokenFromInspector(harness, WIDTH);

      await waitForTokenBinding(harness, WIDTH, UNBOUND);
      await waitForPropertyValue(harness, WIDTH, libraryNumberText(SIZING));
    });
  });

  it('TOK-INSP-003 — typing { into a field opens the same picker, and its search narrows it', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      const picker = await openInspectorTokenPickerByBrace(harness, WIDTH);
      await (await picker.property(SEARCH_TOKENS)).typeValue(SIZING);
      await (await picker.property(SIZING)).click();
      await waitForTokenBinding(harness, WIDTH, SIZING);
      await picker.waitForOpen();
      await harness.input.keyboard.press('Escape');
      await picker.waitForClosed();

      await waitForTokenBinding(harness, WIDTH, SIZING);
    });
  });

  it("TOK-INSP-004 — \"Create token from value\" makes a Token holding the field's value and binds the field to it", async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      const width = await readPropertyValue(harness, WIDTH);

      await createTokenFromField(harness, WIDTH, 'inspector.width');

      await waitForTokenBinding(harness, WIDTH, 'inspector.width');
      await waitForPropertyValue(harness, WIDTH, width);
    });
  });

  it('TOK-INSP-005 — a colour binds from the Tokens tab its value opens', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      await bindColorTokenFromInspector(harness, FILL_1_COLOR, COLOUR);

      await waitForTokenBinding(harness, FILL_1_COLOR, COLOUR);
    });
  });

  it("TOK-INSP-006 — the Text section's Style slot binds a whole Typography Token", async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.text]);

      await bindTokenFromInspector(harness, TEXT_STYLE, TYPOGRAPHY);

      await waitForTokenBinding(harness, TEXT_STYLE, TYPOGRAPHY);
      await waitForTokenBinding(harness, FONT_SIZE, TYPOGRAPHY);
    });
  });
});

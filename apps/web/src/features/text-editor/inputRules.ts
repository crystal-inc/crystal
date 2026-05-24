/**
 * Auto-replacement input rules for typographically-aware text editing.
 *
 * Fires on every keystroke that completes a matching pattern; the replacement
 * is a single transaction so undo reverts the whole substitution (cmd+z after
 * a `"` swap restores the straight quote).
 *
 * Set of rules — matches what Pages / Word / Notion do by default; many
 * design tools notably do NOT do any of these (long-standing user
 * request), so this is one of the easiest competitive wedges to ship.
 *
 *   `"` → `"` or `"` based on context (curly quote, locale-neutral)
 *   `'` → `'` or `'` (single curly quote)
 *   `--` → `–` (en dash)
 *   `---` → `—` (em dash)
 *   `...` → `…` (horizontal ellipsis)
 *   `(c)` → `©`, `(r)` → `®`, `(tm)` → `™`
 *
 * Caveats: rules only fire when the user TYPES the trigger character at the
 * end of a match. Pasting text containing the patterns leaves them alone
 * (matches what users expect — paste preserves whatever was on the
 * clipboard). The `escape` rule (backslash-prefix) is intentionally NOT
 * implemented; users who want a literal `--` can press cmd+z to revert the
 * auto-replacement.
 */
import { InputRule, inputRules } from 'prosemirror-inputrules';
import type { Plugin } from 'prosemirror-state';

const SMART_QUOTES = {
  openDouble: '\u201C',
  closeDouble: '\u201D',
  openSingle: '\u2018',
  closeSingle: '\u2019',
};

/**
 * Decide which curly quote (open vs close) to insert based on the character
 * IMMEDIATELY before the typed quote.
 *
 *   - Start of paragraph, after whitespace, or after an opening bracket →
 *     opening quote (the user is starting a quotation).
 *   - Otherwise (after a letter, digit, or closing punctuation) → closing
 *     quote (the user is ending one or using it as an apostrophe).
 *
 * Mirrors the Unicode "smart-quotes" convention used by Word / Pages.
 */
function pickQuote(open: string, close: string): InputRule {
  // The regex sees ONLY the typed `"` character; we read the prior char
  // off the transaction's source range to decide open vs close.
  const trigger = open === '\u201C' ? '"' : "'";
  return new InputRule(new RegExp(`${trigger}$`), (state, _match, start, _end) => {
    const prevChar = start > 0 ? state.doc.textBetween(start - 1, start, ' ') : '';
    const isOpening =
      prevChar === '' ||
      /\s/.test(prevChar) ||
      /[\u00AB\u2039(\[{]/.test(prevChar);
    return state.tr.insertText(isOpening ? open : close, start, start + 1);
  });
}

const TYPOGRAPHIC_RULES: InputRule[] = [
  pickQuote(SMART_QUOTES.openDouble, SMART_QUOTES.closeDouble),
  pickQuote(SMART_QUOTES.openSingle, SMART_QUOTES.closeSingle),
  // Order matters: `---` must come BEFORE `--` so the longer pattern wins.
  // PM tries rules in array order — the first match consumes the trigger.
  new InputRule(/---$/, '\u2014'), // em dash
  new InputRule(/--$/, '\u2013'),  // en dash
  new InputRule(/\.\.\.$/, '\u2026'), // horizontal ellipsis
  new InputRule(/\(c\)$/i, '\u00A9'), // ©
  new InputRule(/\(r\)$/i, '\u00AE'), // ®
  new InputRule(/\(tm\)$/i, '\u2122'), // ™
];

export function typographicInputRules(): Plugin {
  return inputRules({ rules: TYPOGRAPHIC_RULES });
}

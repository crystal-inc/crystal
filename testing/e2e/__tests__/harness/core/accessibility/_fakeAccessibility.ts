import { selectorForAccessibleName } from '../../../../harness/core/accessibility/element.ts';
import { WEB_CHROMIUM_PROFILE } from '../../../../harness/core/runtime/automationProfile.ts';
import { WEB_TARGET } from '../../../../harness/core/runtime/target.ts';

/**
 * The web accessible-name selector, asked for rather than spelled out.
 *
 * A fake `$$` has to recognise the query the harness actually sends, and that
 * is an XPath union the harness now builds itself — it stopped handing WDIO an
 * `aria/<name>` string once two clauses of WDIO's expansion turned out to be
 * quadratic (see `webAccessibleNameSelector`). Asking the harness keeps every
 * fake honest about what a lookup sends without pinning its wording here.
 */
export function webNameSelector(name: string): string {
  return selectorForAccessibleName(WEB_TARGET, WEB_CHROMIUM_PROFILE, name);
}

/**
 * Is this the platform's accessible-name query?
 *
 * `aria-label` is what tells it apart: it is a naming attribute the name union
 * asks about, and the label supplement — which is only ever about `<label>` —
 * never mentions.
 */
export function isAccessibleNameQuery(selector: string): boolean {
  return nameFromSelector(selector) !== null;
}

/**
 * Is this the supplementary XPath for a control named by a `<label>` — wrapping
 * it, or associated by `for` — markup the name query cannot express (see
 * `selectorForLabelledControlName`)?
 *
 * A property lookup asks BOTH questions. A fake DOM that contains no wrapping
 * labels has no answer to this one, and saying so plainly is what keeps those
 * tests about the behaviour they were written for. A fake that DOES model a
 * wrapping label answers both — see
 * `__tests__/harness/editor/wrappingLabel.test.ts`.
 *
 * Both are now relative XPath unions, so the supplement is the relative XPath
 * that is not the name query. Everything else a fake receives — a CSS selector
 * for a dialog, a role, an id — is neither, and stays that fake's own business.
 */
export function isLabelledControlQuery(selector: string): boolean {
  return selector.startsWith('.//') && !isAccessibleNameQuery(selector);
}

/**
 * The name a web accessible-name query is asking for, for a fake that answers
 * by name rather than by matching a selector it was handed. Every clause of the
 * union states the name; the `aria-label` one is the plainest to read it back
 * out of.
 */
export function nameFromSelector(selector: string): string | null {
  return /\[@aria-label = "([^"]*)"\]/.exec(selector)?.[1] ?? null;
}

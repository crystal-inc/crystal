/**
 * A property lookup asks TWO questions: the platform's own accessible-name
 * query, and the supplementary XPath for a control named by a `<label>` —
 * wrapping it, or associated by `for` — markup WDIO's `aria/` cannot express
 * (see `selectorForLabelledControlName`).
 *
 * A fake DOM that contains no wrapping labels has no answer to the second one,
 * and saying so plainly is what keeps these tests about the behaviour they were
 * written for. A fake that DOES model a wrapping label answers both — see
 * `__tests__/harness/editor/wrappingLabel.test.ts`.
 *
 * The supplement is the only selector the harness builds as a relative XPath,
 * so its shape is what identifies it.
 */
export function isAccessibleNameQuery(selector: string): boolean {
  return !selector.startsWith('.//');
}

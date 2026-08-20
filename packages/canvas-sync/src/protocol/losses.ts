/**
 * Turning a list of refused values into something a person reads.
 *
 * Here rather than in each surface because BOTH surfaces say it — Crystal's Sync
 * panel and the plugin's own status line — and two renderings of one fact drift
 * into two different accounts of what a pairing lost.
 *
 * The whole problem this solves is repetition. A refused value is not an
 * exception on a real page — a document built from one styled component refuses
 * the same value on every instance of it — so it is a hundred identical
 * exceptions. One line per element would bury the pairing's status under its own
 * footnotes and make a genuinely unusual loss — the one angular gradient —
 * impossible to spot. So identical losses are said once, and the elements are
 * NAMED rather than counted, because a count is not something a designer can act
 * on.
 *
 * The case that made this rule was `PASS_THROUGH`, figma's default blend on every
 * frame and group, which used to be refused on every one of them. CRY-168 stopped
 * refusing it — it reads as `normal`, matching the `.fig` importer — which lowers
 * the volume without changing the argument.
 */

import type { PageRejectionReason, RejectedNode, RejectedPage, UnreadableValue } from './envelope';

/**
 * The `kind` a cut PAGE carries in the shared list.
 *
 * Restated here rather than imported from `../reconcile` so that the protocol
 * layer does not reach into the reconciler for a word it puts on a wire. A test
 * pins the two agreeing, which is what stops one moving without the other.
 */
const PAGE_CUT_KIND = 'page';

/** Every element that lost the SAME value for the SAME reason. */
export interface UnreadableGroup {
  readonly property: string;
  readonly detail: string;
  /** The elements, by the name their own tool shows, in the order reported. */
  readonly names: readonly string[];
}

/** How many elements a sentence names before it starts counting. */
export const UNREADABLE_NAMES_SHOWN = 3;

/**
 * One group per (property, reason) pair, in first-seen order.
 *
 * Grouped by the REASON too, not only the property: two elements can lose their
 * fills for different reasons — one an angular gradient, one a paint that varies
 * across text ranges — and a sentence that merged them would attach one reason
 * to elements it is not true of.
 */
export function groupUnreadableValues(values: readonly UnreadableValue[]): readonly UnreadableGroup[] {
  const groups = new Map<string, { property: string; detail: string; names: string[] }>();
  for (const value of values) {
    // A property name never contains a space, so one is separator enough:
    // two entries share a key only when both halves match exactly.
    const key = `${value.property} ${value.detail}`;
    const group = groups.get(key);
    const name = value.name === '' ? value.nodeKey : value.name;
    if (group === undefined) groups.set(key, { property: value.property, detail: value.detail, names: [name] });
    else group.names.push(name);
  }
  return [...groups.values()];
}

/**
 * One group as a sentence: what was lost, on which elements, and why.
 *
 * "Carried without" and not "not carried", because the elements DID cross — the
 * distinction is the entire point of this channel, and a surface that blurred it
 * would send a designer looking for elements that are right there.
 */
export function describeUnreadableGroup(group: UnreadableGroup, shown = UNREADABLE_NAMES_SHOWN): string {
  const named = group.names.slice(0, shown).join(', ');
  const rest = group.names.length - Math.min(shown, group.names.length);
  const elements = rest === 0 ? named : `${named} and ${rest} more`;
  return `Carried without ${group.property}: ${elements} — ${group.detail}`;
}

/**
 * One change the far side could not apply, as a sentence.
 *
 * Here for the same reason everything above is: BOTH surfaces say it — the
 * plugin's own status line, from its own memory, and Crystal's pairing list,
 * from the report. Two renderings of one refusal drift into two accounts of what
 * happened, and this is the one a designer reads when an edit they made is not
 * on the other canvas.
 *
 * "Could not be applied" and not "not carried": the element crossed and the
 * change was asked for. What failed is the write, which is a different thing
 * from a boundary refusing to carry something, and sending a designer looking
 * for a missing element would waste their time.
 */
export function describeWriteRefusal(refusal: RejectedNode): string {
  const element = refusal.name === '' ? refusal.nodeKey : refusal.name;
  return `Could not be applied in the paired file: ${element} — ${refusal.detail}`;
}

/**
 * Why a page could not be made, in words rather than in a code.
 *
 * Its own sentence per reason, because the two are acted on completely
 * differently and a shared phrasing would blur them: a page limit is answered by
 * a plan or by one fewer page, and a refusal is answered by looking at what the
 * other document did. Neither is answered by waiting.
 */
const PAGE_REJECTION_SENTENCE: Record<PageRejectionReason, string> = {
  PageLimitReached: 'the paired file cannot hold another page',
  WriteRefused: 'the paired file refused to make it',
};

/**
 * One page that did not cross, as a sentence.
 *
 * Said on BOTH surfaces, like every other loss, and for the same reason: two
 * renderings of one refusal drift into two accounts of what a pairing lost.
 *
 * A page is the largest thing this feature can drop — everything on it goes
 * with it — so the sentence says so plainly rather than leaving a designer to
 * infer it from a page missing on one side.
 */
export function describePageRejection(refusal: RejectedPage): string {
  const page = refusal.name === '' ? refusal.pageKey : refusal.name;
  return `Page not carried: ${page} — ${PAGE_REJECTION_SENTENCE[refusal.reason]}. ${refusal.detail}`;
}

/**
 * One thing the pairing does not carry, as a sentence.
 *
 * The cut list holds pages and elements together, because a designer asking what
 * did not cross should have one place to look — so it needs one rendering, or
 * the two surfaces that show it describe one loss in two ways. That is the rule
 * the unreadable list already follows, applied to the list beside it.
 *
 * A page says only what it is called: naming its `kind` would read as
 * "Explorations (page)", which tells a designer nothing they cannot see.
 */
export function describeCut(cut: RejectedNode): string {
  const named = cut.name === '' ? cut.nodeKey : cut.name;
  return cut.kind === PAGE_CUT_KIND
    ? `Page not carried: ${named} — ${cut.detail}`
    : `Not carried: ${named} (${cut.kind}) — ${cut.detail}`;
}

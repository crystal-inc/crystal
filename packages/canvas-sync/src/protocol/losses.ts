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
 *
 * ## What a `detail` may be
 *
 * Every sentence below reads a `detail` off the wire and puts it in front of a
 * person, so there is one rule about what may be in that field: **a detail is a
 * sentence written for a designer by the side that refused.** It is never an
 * error message caught from a host.
 *
 * The distinction is not stylistic. A host's error names capabilities, internal
 * identifiers and the host itself; the plugin ships to a public listing where
 * review says plainly not to talk to end users through developer error
 * messages, and where the reader has never heard of this product. Passing such
 * a string through to here is how one reached a designer's screen reading
 * `Capability "node.radialGradientFill" is unavailable on host "figma"`.
 *
 * The rule is kept where the words are CAUGHT rather than here, and that is
 * deliberate: only the catch site knows it is holding a host's words, and there
 * is more than one surface that renders a detail without going through these
 * functions at all. So the client turns a caught error into a designer sentence
 * and sends the host's own words to its developer channel, and by the time a
 * detail reaches this file it is already something a person can read. These
 * functions therefore do no sanitising — a filter here would be a second guess
 * about a string that should never have arrived, and would quietly make it
 * survivable to keep sending one.
 */

import type { AdoptionPlan, SyncAdoption } from '../reconcile/state';
import type { PageRejectionReason, RejectedNode, RejectedPage, UnreadableValue } from './envelope';

/**
 * The `kind` a cut PAGE carries in the shared list.
 *
 * Restated here rather than imported from `../reconcile` so that the protocol
 * layer does not reach into the reconciler for a word it puts on a wire. A test
 * pins the two agreeing, which is what stops one moving without the other.
 */
const PAGE_CUT_KIND = 'page';

/**
 * Which surface a sentence is being READ ON.
 *
 * Every sentence in this file that mentions a file at all needs it, because the
 * two surfaces are looking at different halves of one pairing and neither can be
 * described in the other's words. `client` and `document` are the pairing's names
 * for its two sides, and a surface that guessed would eventually get it backwards
 * on the one screen where backwards means somebody presses the wrong button — or,
 * more quietly, reads a confident sentence about where something happened that is
 * wrong half the time.
 *
 * It is named for adoption because that is what first needed it, and it is left
 * named that way deliberately: it is ONE voice vocabulary for the whole file, and
 * a second type meaning the same thing is how two surfaces come to disagree.
 */
export type AdoptionVoice = 'document' | 'client';

/** How each voice refers to the two files, so no sentence has to spell it twice. */
const NAMES: Record<AdoptionVoice, { readonly own: string; readonly other: string }> = {
  document: { own: 'this document', other: 'the paired file' },
  client: { own: 'this file', other: 'the Crystal document' },
};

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
 *
 * The sentence has to say WHERE, and where is not the same word on the two
 * surfaces. A write refusal is always the client's: Crystal sends changes and the
 * client is the side that either applies them to its file or cannot. Crystal's
 * panel is therefore reading about somewhere else, and the plugin's panel is
 * reading about the file it is open in. Saying "in the paired file" on both — as
 * this did — put a confident sentence about a place in front of the one reader
 * for whom it names the wrong file, about refusals that side had just produced
 * itself. Same family as the "Crystal refused the connection" line that was
 * removed from `ui.html`: not a vague sentence, a precise and wrong one.
 */
export function describeWriteRefusal(refusal: RejectedNode, voice: AdoptionVoice): string {
  const element = refusal.name === '' ? refusal.nodeKey : refusal.name;
  return `Could not be applied in ${CLIENT_FILE[voice]}: ${element} — ${refusal.detail}`;
}

/**
 * How each voice names the CLIENT's file, which is where a write is refused.
 *
 * A table rather than a branch, so the fact it encodes — the refusal happened on
 * the client's side, whoever is reading — is stated once and is exhaustive over
 * the voices. A third surface would not compile until it said which file it is
 * looking at.
 */
const CLIENT_FILE: Record<AdoptionVoice, string> = {
  document: NAMES.document.other,
  client: NAMES.client.own,
};

/**
 * Why a page could not be made, in words rather than in a code, and in the
 * words of whichever surface is reading.
 *
 * Its own sentence per reason, because the two are acted on completely
 * differently and a shared phrasing would blur them: a page limit is answered by
 * a plan or by one fewer page, and a refusal is answered by looking at what the
 * other document did. Neither is answered by waiting.
 *
 * The FILE is a parameter for the same reason it is one on
 * {@link describeWriteRefusal}, and this table used to name it outright as "the
 * paired file". A page rejection is always the CLIENT's — Crystal asks for a
 * page and the client either makes it or cannot — so the only person who ever
 * read this sentence was looking at the very file it called somebody else's.
 */
const PAGE_REJECTION_SENTENCE: Record<PageRejectionReason, (file: string) => string> = {
  PageLimitReached: (file) => `${file} cannot hold another page`,
  WriteRefused: (file) => `${file} refused to make it`,
};

/**
 * One page that did not cross, as a sentence.
 *
 * Worded here rather than at whichever surface renders it, like every other loss
 * in this file and for the same reason: two renderings of one refusal drift into
 * two accounts of what a pairing lost. Today the plugin's own status line is the
 * one surface that says it — Crystal's panel reaches a cut page through
 * {@link describeCut} instead — and the `voice` is what lets a second surface
 * pick it up without restating the sentence in its own words.
 *
 * A page is the largest thing this feature can drop — everything on it goes
 * with it — so the sentence says so plainly rather than leaving a designer to
 * infer it from a page missing on one side.
 */
export function describePageRejection(refusal: RejectedPage, voice: AdoptionVoice): string {
  const page = refusal.name === '' ? refusal.pageKey : refusal.name;
  return `Page not carried: ${page} — ${PAGE_REJECTION_SENTENCE[refusal.reason](CLIENT_FILE[voice])}. ${refusal.detail}`;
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

// ---------------------------------------------------------------------------
// What a first pairing is about to do — said the same way on both surfaces.
//
// A mode names the AUTHORITATIVE side and a person needs to hear about their
// OWN: `client` means the client's file is authoritative, which from Crystal's
// panel reads "this document is rebuilt" and from the plugin's panel reads
// "Crystal is rebuilt from this file". One fact, two sentences — which is what
// `AdoptionVoice`, declared at the top of this file, is for.
// ---------------------------------------------------------------------------

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/**
 * One mode, as the choice it is, from the point of view of one surface.
 *
 * Says what happens rather than naming a side, because "client" and "document"
 * are the pairing's words for its two halves and neither is what a person is
 * looking at.
 */
export function describeAdoptionMode(mode: SyncAdoption, voice: AdoptionVoice): string {
  const { own, other } = NAMES[voice];
  if (mode === 'merge') return `Merge — keep both, and delete nothing on either side`;
  const rebuilt = mode === (voice === 'document' ? 'client' : 'document') ? own : other;
  const from = rebuilt === own ? other : own;
  return `Rebuild ${rebuilt} from ${from}`;
}

/**
 * One mode, as the BUTTON a person presses — which is not always the same thing
 * as the mode.
 *
 * A mode that would remove content from the far side is not Crystal's alone to
 * confirm, so pressing it ASKS rather than does. The label has to say so, or the
 * one press whose effect is nothing looks exactly like the one press that
 * destroys a file — and the person cannot tell which they just made.
 *
 * The prefix rather than a rewritten sentence, deliberately: `describeAdoptionMode`
 * is the one place a mode becomes words, and a second phrasing of "rebuild the
 * paired file" is a second phrasing that can come to disagree with it.
 *
 * `needsConsent` is passed in rather than derived here, because the rule that
 * decides it belongs to the reconciler (`needsClientConsent`) and this layer
 * deliberately does not reach into it for anything it puts on a screen or a wire.
 */
export function describeAdoptionChoice(mode: SyncAdoption, voice: AdoptionVoice, needsConsent: boolean): string {
  const said = describeAdoptionMode(mode, voice);
  return needsConsent ? `Ask — ${said}` : said;
}

/**
 * A mode only the OTHER side can agree to, said to whichever side is reading.
 *
 * The two voices are deliberately different SENTENCES rather than one sentence
 * with the names swapped, because the two people are in different moments. The
 * person in Crystal has just pressed something and needs to know it did not
 * happen and why; the person in the other tool has been handed a question they
 * did not ask for and needs to know what it would cost them and what to do. One
 * wording serving both would be vague for both.
 *
 * The precondition is `needsClientConsent`: this speaks about `plan.client`'s
 * loss, so calling it about a plan that removes nothing there would print a
 * confident sentence about zero elements.
 */
export function describeAdoptionNeedsConsent(plan: AdoptionPlan, voice: AdoptionVoice): string {
  const cost = `${count(plan.client.removed, 'element')} and ${count(plan.client.removedPages, 'page')}`;
  // Its own sentence, and only when there is one to say.
  //
  // `cost` counts what the pairing can NAME, and on an ordinary figma page that
  // is nothing — which is how this came to read "0 elements and 1 page" over a
  // button that would delete forty-one. The rest is said here rather than folded
  // into `cost`, because which page a dropped element sits on is precisely what
  // nobody could read: attributing it to the page being removed would be a guess
  // wearing a count's clothes. The RULE is stated instead, and it is exact.
  //
  // Its own sentence, and one per voice, so it can be dropped whole when there
  // is nothing to declare — which leaves the ordinary refusal byte-identical to
  // what it has always been rather than rephrasing a sentence people already
  // read. The two voices are written out rather than assembled from one, for
  // the reason stated on this function: the two people are in different
  // moments, and the one hearing "this file" is the one whose work goes.
  const beyond =
    plan.client.unreported === 0
      ? ''
      : voice === 'document'
        ? ` The paired file also holds ${count(plan.client.unreported, 'element')} this pairing cannot ` +
          `describe, and a page takes everything on it.`
        : ` This file also holds ${count(plan.client.unreported, 'element')} this pairing cannot ` +
          `describe, and a page takes everything on it.`;
  if (voice === 'document') {
    return (
      `Not applied. That would REMOVE ${cost} from the paired file, and only somebody there can ` +
      `agree to it — they have been asked.${beyond} Nothing has been changed in either file.`
    );
  }
  return (
    `${describeAdoptionMode(plan.mode, 'client')} — somebody in the Crystal document has asked for this, ` +
    `and it would REMOVE ${cost} here.${beyond} Nothing has been changed in either file. ` +
    `Choose it here if you agree.`
  );
}

/**
 * How much a side HOLDS, which is not the same as how much of it can cross.
 *
 * The total leads and the caveat follows, because the number a person deciding
 * needs first is the size of the file in front of them. Leading with the
 * describable count meant opening the sentence with "holds 0 elements" about a
 * figma page of groups — and a reader who stops there has been told the file is
 * empty, whatever the rest of the line goes on to say.
 *
 * The breakdown is what keeps the rest of the sentence readable: it is why a
 * mode can report "0 elements and 1 page are REMOVED" about a file this line
 * has just said holds four. Removal is counted in what the pairing can name,
 * and a page takes everything on it either way.
 *
 * Byte-identical to the old sentence when there is nothing to declare, which is
 * every pairing where both reads succeeded.
 */
function describeHolding(name: string, holds: number, holdsPages: number, unreported: number): string {
  const on = ` on ${count(holdsPages, 'page')}`;
  if (unreported === 0) return `${name} holds ${count(holds, 'element')}${on}`;
  return (
    `${name} holds ${count(holds + unreported, 'element')}${on}, ` +
    `${unreported} of them beyond what this pairing can describe`
  );
}

/**
 * What a mode does to ONE side, in the numbers a person needs before deciding.
 *
 * Three facts and no adjectives: what is there now, what arrives, what goes. The
 * removal is stated even when it is nothing, because "nothing is removed" is the
 * sentence that makes a merge choosable — silence there would read as an
 * omission rather than as a promise.
 *
 * The fourth fact appears only when it is not zero, and it is the one whose
 * absence made this sentence a lie. Every number here counts elements the
 * pairing can TALK about, and a figma page of groups reports none of its
 * content as such — so this used to read "the paired file holds 0 elements on 1
 * page" about a file holding forty-one, over a button that would delete them.
 */
export function describeAdoptionSide(plan: AdoptionPlan, side: AdoptionVoice, voice: AdoptionVoice): string {
  const outcome = plan[side];
  const name = side === voice ? NAMES[voice].own : NAMES[voice].other;
  const holds = describeHolding(name, outcome.holds, outcome.holdsPages, outcome.unreported);
  const arriving =
    outcome.arriving === 0 && outcome.arrivingPages === 0
      ? 'nothing arrives'
      : `${count(outcome.arriving, 'element')} and ${count(outcome.arrivingPages, 'page')} arrive`;
  const removed =
    outcome.removed === 0 && outcome.removedPages === 0
      ? 'nothing is removed'
      : `${count(outcome.removed, 'element')} and ${count(outcome.removedPages, 'page')} are REMOVED`;
  return `${holds}; ${arriving}; ${removed}.`;
}

/**
 * Where arriving content lands, when there is anything to say about it.
 *
 * `null` when nothing arrives, because a sentence about where nothing landed is
 * noise on a screen somebody is reading to make a decision.
 *
 * A merge normally reports no overlap — arriving content lands on pages created
 * for it — and that is worth SAYING rather than leaving as an absence, because
 * "your work will not be buried" is the single thing a person most wants to know
 * about a mode that keeps both files. The unmeasured count rides along when it is
 * not zero, so the number is never presented as more certain than it is.
 */
export function describeAdoptionOverlap(plan: AdoptionPlan, side: AdoptionVoice, voice: AdoptionVoice): string | null {
  const outcome = plan[side];
  if (outcome.arriving === 0) return null;
  const name = side === voice ? NAMES[voice].own : NAMES[voice].other;
  const unmeasured =
    outcome.unmeasured === 0 ? '' : ` ${count(outcome.unmeasured, 'arriving element')} could not be measured.`;
  if (outcome.overlapping === 0) {
    return `Nothing arriving in ${name} lands on top of what is already there — it arrives on its own pages, where it was drawn.${unmeasured}`;
  }
  return `${count(outcome.overlapping, 'arriving element')} in ${name} land${outcome.overlapping === 1 ? 's' : ''} on top of something already there.${unmeasured}`;
}

/**
 * Which pages are arriving, by name, when a name is worth reading.
 *
 * `null` when none arrive. Named rather than counted because a page is the
 * container everything else lands in, and `Page 1` arriving into a file that
 * already holds a `Page 1` is the confusion a person should meet in a sentence
 * rather than in their layer list. Nothing is renamed to prevent it: a rename is
 * an edit, and it would cross the pairing and rename a page in the other file.
 */
export function describeArrivingPages(plan: AdoptionPlan, side: AdoptionVoice): string | null {
  const names = plan[side].arrivingPageNames;
  if (names.length === 0) return null;
  return `Pages arriving: ${names.join(', ')}.`;
}

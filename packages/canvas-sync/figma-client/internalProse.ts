/**
 * Taking internal prose out of the artifact that ships to strangers.
 *
 * The bundle carries the whole capability registry, because the client reads it
 * to know what can cross. Most of that registry is DATA — which host supports
 * which operation — and the artifact genuinely needs it. But each row also
 * carries a `note`: a sentence written for whoever maintains the registry,
 * explaining why a host was marked the way it was. Those notes name the
 * internal codename, name a competing tool, and in one case cite a ticket id.
 *
 * None of it is secret and none of it is disqualifying on its own. It is simply
 * material nobody decided to publish, sitting inside an artifact that goes to a
 * public listing under a different name from the one it keeps using.
 *
 * Stripping it is safe in the strongest sense available: `note` has no runtime
 * reader at all. The registry is consumed through the support lookup, which
 * reads a row's host column and nothing else, so a note is dead weight from the
 * moment it is bundled. That is what makes this a hygiene change rather than a
 * behavioural one, and it is why the strip empties the notes rather than
 * touching the rows around them.
 *
 * What is deliberately NOT stripped is the host columns themselves. They are
 * the registry — the single source of truth for what is supported — and an
 * artifact shipping a different one from the source would be exactly the second
 * opinion the registry exists to prevent. They also read as structural keys
 * rather than as prose. The build reports what remains rather than hiding it.
 */

/**
 * One `note:` property with a string literal after it, in minified output.
 *
 * Both quote styles, because the bundler keeps whichever the source used and
 * the registry uses both. The bodies allow an escaped character so a note
 * containing a quote is matched whole rather than cut at its first escape —
 * getting that wrong would leave a dangling literal and a bundle that does not
 * parse, which is the one failure mode worth spending a character class on.
 */
const NOTE_LITERAL = /note:("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g;

/** An emptied note, which is what every matched note becomes. */
const EMPTY_NOTE = 'note:""';

export interface ProseStrip {
  /** The bundle, with every note emptied. */
  readonly code: string;
  /** How many notes actually carried prose and no longer do. */
  readonly notesEmptied: number;
  /** How many bytes that removed. */
  readonly bytesRemoved: number;
}

/**
 * Empty every capability note in a bundle, and say how much that removed.
 *
 * A note that was already empty is not counted: the build prints this number,
 * and a report that counted no-ops would claim work it did not do.
 */
export function stripInternalProse(code: string): ProseStrip {
  let notesEmptied = 0;
  const stripped = code.replace(NOTE_LITERAL, (_whole: string, literal: string) => {
    if (literal.length > 2) notesEmptied += 1;
    return EMPTY_NOTE;
  });
  return { code: stripped, notesEmptied, bytesRemoved: code.length - stripped.length };
}

/**
 * How many times a token appears, counted literally.
 *
 * Not a regular expression, so a token carrying regex punctuation — `CRY-`
 * today, anything a later reviewer adds — is counted as the characters it is
 * rather than as a pattern somebody has to remember to escape.
 */
export function countOccurrences(code: string, token: string): number {
  if (token === '') return 0;
  let count = 0;
  let at = code.indexOf(token);
  while (at !== -1) {
    count += 1;
    at = code.indexOf(token, at + token.length);
  }
  return count;
}

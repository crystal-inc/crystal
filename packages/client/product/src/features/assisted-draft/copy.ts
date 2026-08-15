/**
 * The FROZEN permitted vocabulary for the assisted-draft surface.
 *
 * Track A design §5: "No quality claim of any kind in product copy" is the requirement most likely
 * to erode, because copy gets edited by people who have not read §27, and because the tempting words
 * are exactly the ones a marketer reaches for. So the vocabulary is a list, and a test asserts every
 * user-visible string the surface renders is drawn from it.
 *
 * Two rules hold this together, and both are checked by
 * `__tests__/features/assisted-draft/assistedDraftCopy.dom.test.tsx`:
 *
 *  1. every value here is free of the forbidden substrings below;
 *  2. every string the rendered surface shows — text nodes and accessible names alike — is one of
 *     these values, or the user's own words echoed back.
 *
 * Adding a sentence to the surface therefore means adding it here first, where the check can see it.
 * The permitted label is "assisted draft". It is never "professionally useful", and never
 * `frontier`.
 */

/**
 * Substrings no user-visible string may contain, matched case-insensitively.
 *
 * The first six are §5's own list. The rest are the superlatives that would smuggle the same claim
 * back in wearing different words — §5 forbids "superlatives generally", and a general prohibition
 * that no check can evaluate is a prohibition that erodes.
 */
export const FORBIDDEN_COPY_SUBSTRINGS: readonly string[] = Object.freeze([
  'professional',
  'frontier',
  'best',
  'optimal',
  'high-quality',
  'high quality',
  'production-ready',
  'production ready',
  'perfect',
  'flawless',
  'premium',
  'world-class',
  'state-of-the-art',
  'superior',
  'unmatched',
  'unrivalled',
  'unrivaled',
  'finest',
  'greatest',
  'smartest',
  'fastest',
  'highest',
  'beautiful',
  'stunning',
  'gorgeous',
  'expert',
  'pixel-perfect',
  'industry-leading',
  'cutting-edge',
]);

export const ASSISTED_DRAFT_COPY = Object.freeze({
  /** §27's permitted label, and the surface's own name. */
  surfaceTitle: 'Assisted draft',
  surfaceIntro:
    'Describe what you want and one draft is produced. You decide whether it goes into your document.',

  checkingStatus: 'Checking whether assisted drafts are available.',

  unavailableTitle: 'Assisted drafts are not available here yet',
  unavailableBody: 'This workspace cannot produce an assisted draft right now.',

  briefLabel: 'Describe what you want',
  briefHint: 'One draft is produced per description.',
  briefSubmit: 'Produce draft',
  briefRepeatRefused:
    'That is the same description. Describe something different to start another draft.',

  retentionOnTitle: 'Retention is on for this workspace',
  retentionOnBody:
    'Your description, the draft, its render, your decision, and any edits you make after placing it are kept.',
  retentionOffTitle: 'Retention is off for this workspace',
  retentionOffBody: 'Nothing from this draft is kept.',

  generatingTitle: 'Working on your draft',
  /**
   * One line per stage the server can actually be observed to be in, plus a neutral line for "we
   * cannot see a stage right now".
   *
   * §21 forbids fabricated progress. There is no `checking` or `rendering` line here because the run
   * projection does not distinguish those states — a line claiming them would be a stage indicator
   * for a stage nobody is watching.
   */
  stagePreparing: 'Preparing the request.',
  stageDrafting: 'Drafting.',
  stageUnknown: 'Working.',

  attestTitle: 'Review this draft',
  attestBody:
    'You are deciding for yourself whether this draft is usable. Placing it records your decision.',
  attestBriefLabel: 'Your description',
  renderLabel: 'Draft render',
  renderUnavailable: 'Render unavailable',

  checksTitle: 'Checks',
  checkStructureLabel: 'Structure',
  checkConventionsLabel: 'Conventions',
  checkReuseLabel: 'Similarity to reference material',
  checkPassed: 'Passed',
  checkIssues: 'Issues found',
  checkNotApplicable: 'Not applicable',
  checkCleared: 'Cleared',
  checkBlocked: 'Blocked',
  checkUndetermined: 'Undetermined',

  commitAction: 'Place in document',
  declineAction: 'Discard',
  committingStatus: 'Placing the draft.',

  committedTitle: 'Placed in your document',
  committedBody: 'Undo once to take it back.',

  rejectedTitle: 'This draft was not placed',
  reasonDeclined: 'You discarded it.',
  reasonBlocked: 'A check blocked it.',
  reasonGenerationFailed: 'The draft could not be produced.',
  reasonRenderMismatch:
    'The render changed before it was placed, so your decision no longer matched what was shown.',
  reasonCommitRefused:
    'The document changed, so the draft no longer fits where it was going to go.',

  startNewAction: 'Start a new draft',
  newDraftHint: 'A new draft needs a new description.',
} as const);

export type AssistedDraftCopyKey = keyof typeof ASSISTED_DRAFT_COPY;

/** Every permitted user-visible string, for the copy check to compare a rendered DOM against. */
export function permittedCopyStrings(): readonly string[] {
  return Object.values(ASSISTED_DRAFT_COPY);
}

/** The forbidden substrings a value contains, if any. Empty means the value is permitted. */
export function forbiddenSubstringsIn(value: string): readonly string[] {
  const haystack = value.toLocaleLowerCase('en-US');
  return FORBIDDEN_COPY_SUBSTRINGS.filter((forbidden) =>
    haystack.includes(forbidden),
  );
}

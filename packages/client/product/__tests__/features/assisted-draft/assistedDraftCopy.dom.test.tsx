import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AssistedDraftPanel } from '@/features/assisted-draft/AssistedDraftPanel';
import {
  ASSISTED_DRAFT_COPY,
  FORBIDDEN_COPY_SUBSTRINGS,
  forbiddenSubstringsIn,
  permittedCopyStrings,
} from '@/features/assisted-draft/copy';
import type {
  AssistedDraftCandidateV1,
  AssistedDraftStateV1,
} from '@/features/assisted-draft/contracts';

/**
 * Track A design §5, made mechanical.
 *
 * The frozen vocabulary is only worth something if it is what the surface actually renders. So this
 * suite walks the rendered DOM of EVERY state and asserts that each visible string — text node and
 * accessible name alike — is one of `ASSISTED_DRAFT_COPY`'s values, or the user's own description
 * echoed back.
 *
 * A new sentence in the panel that is not in `copy.ts` fails here. A sentence added to `copy.ts` that
 * reaches for a forbidden word fails in the first block. Neither depends on a reviewer having read
 * §27.
 */

// Vitest runs without `globals`, so RTL's automatic teardown is not registered — an un-cleaned
// render would leak into the next assertion about what the surface offers.
afterEach(cleanup);

/** The user's own words are not product copy. Distinctive so it cannot collide with a copy value. */
const SENTINEL_BRIEF = 'zzz-user-supplied-description-zzz';

const CANDIDATE: AssistedDraftCandidateV1 = Object.freeze({
  draftId: 'draft-1',
  canonicalRenderHash: `sha256:${'1'.repeat(64)}`,
  render: { kind: 'image', dataUrl: 'data:image/png;base64,AA==' },
  checks: { structure: 'passed', conventions: 'issues', reuse: 'cleared' },
} as const);

const EVERY_STATE: readonly AssistedDraftStateV1[] = [
  { kind: 'checking' },
  { kind: 'unavailable' },
  {
    kind: 'brief',
    retentionConsented: false,
    previousBrief: null,
    repeatRefused: false,
  },
  {
    kind: 'brief',
    retentionConsented: true,
    previousBrief: SENTINEL_BRIEF,
    repeatRefused: true,
  },
  {
    kind: 'generating',
    brief: SENTINEL_BRIEF,
    retentionConsented: true,
    observedStage: null,
  },
  {
    kind: 'generating',
    brief: SENTINEL_BRIEF,
    retentionConsented: true,
    observedStage: 'preparing',
  },
  {
    kind: 'generating',
    brief: SENTINEL_BRIEF,
    retentionConsented: true,
    observedStage: 'drafting',
  },
  {
    kind: 'attest',
    brief: SENTINEL_BRIEF,
    retentionConsented: true,
    candidate: CANDIDATE,
    commitInFlight: false,
  },
  {
    kind: 'attest',
    brief: SENTINEL_BRIEF,
    retentionConsented: true,
    candidate: { ...CANDIDATE, render: { kind: 'unavailable' } },
    commitInFlight: false,
  },
  {
    kind: 'attest',
    brief: SENTINEL_BRIEF,
    retentionConsented: true,
    candidate: {
      ...CANDIDATE,
      checks: {
        structure: 'issues',
        conventions: 'passed',
        reuse: 'undetermined',
      },
    },
    commitInFlight: true,
  },
  {
    kind: 'attest',
    brief: SENTINEL_BRIEF,
    retentionConsented: true,
    candidate: {
      ...CANDIDATE,
      checks: {
        structure: 'passed',
        conventions: 'passed',
        reuse: 'blocked',
      },
    },
    commitInFlight: false,
  },
  {
    kind: 'committed',
    brief: SENTINEL_BRIEF,
    retentionConsented: true,
    candidate: CANDIDATE,
  },
  ...(
    [
      'declined',
      'blocked',
      'generation-failed',
      'render-mismatch',
      'commit-refused',
    ] as const
  ).map(
    (reason): AssistedDraftStateV1 => ({
      kind: 'rejected',
      brief: SENTINEL_BRIEF,
      retentionConsented: false,
      reason,
    }),
  ),
];

const ACCESSIBLE_NAME_ATTRIBUTES = [
  'aria-label',
  'aria-placeholder',
  'alt',
  'title',
  'placeholder',
] as const;

function visibleStrings(root: HTMLElement): readonly string[] {
  const found: string[] = [];

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node !== null) {
    const text = (node.textContent ?? '').trim();
    if (text.length > 0) found.push(text);
    node = walker.nextNode();
  }

  for (const element of root.querySelectorAll('*')) {
    for (const attribute of ACCESSIBLE_NAME_ATTRIBUTES) {
      const value = element.getAttribute(attribute)?.trim();
      if (value !== undefined && value.length > 0) found.push(value);
    }
  }

  return found;
}

describe('the permitted vocabulary is frozen', () => {
  it('contains no forbidden substring', () => {
    for (const [key, value] of Object.entries(ASSISTED_DRAFT_COPY)) {
      expect(
        { key, forbidden: forbiddenSubstringsIn(value) },
        `copy key "${key}" makes a claim the product may not make`,
      ).toEqual({ key, forbidden: [] });
    }
  });

  it('keeps §5s own forbidden list intact', () => {
    // The design names these six explicitly. Removing one would quietly reopen the claim.
    for (const required of [
      'professional',
      'frontier',
      'best',
      'optimal',
      'high-quality',
      'production-ready',
    ]) {
      expect(FORBIDDEN_COPY_SUBSTRINGS).toContain(required);
    }
  });

  it('labels the surface an assisted draft', () => {
    expect(ASSISTED_DRAFT_COPY.surfaceTitle).toBe('Assisted draft');
  });
});

describe('every rendered string is drawn from the permitted vocabulary', () => {
  const permitted = new Set([...permittedCopyStrings(), SENTINEL_BRIEF]);

  it.each(
    EVERY_STATE.map((state, index) => [
      `${state.kind}#${index}`,
      state,
    ] as const),
  )('renders only permitted copy in %s', (_label, state) => {
    const { container, unmount } = render(
      <AssistedDraftPanel onAction={() => {}} state={state} />,
    );

    for (const rendered of visibleStrings(container)) {
      expect(
        { rendered, permitted: permitted.has(rendered) },
        `"${rendered}" is not in the frozen assisted-draft vocabulary`,
      ).toEqual({ rendered, permitted: true });
      expect(forbiddenSubstringsIn(rendered)).toEqual([]);
    }

    unmount();
  });
});

describe('the surface offers no second candidate', () => {
  it('shows only a new-draft action after a rejection', () => {
    render(
      <AssistedDraftPanel
        onAction={() => {}}
        state={{
          kind: 'rejected',
          brief: SENTINEL_BRIEF,
          retentionConsented: false,
          reason: 'declined',
        }}
      />,
    );

    // Design §4 forbids a retry affordance: it would be a second candidate with the N hidden in the
    // user's patience. The only control here starts a NEW draft, which needs a new description.
    const buttons = screen.getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual([
      ASSISTED_DRAFT_COPY.startNewAction,
    ]);
  });

  it('offers no brief field at all when the capability is unavailable', () => {
    render(<AssistedDraftPanel onAction={() => {}} state={{ kind: 'unavailable' }} />);

    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(
      screen.getByText(ASSISTED_DRAFT_COPY.unavailableTitle),
    ).toBeTruthy();
  });
});

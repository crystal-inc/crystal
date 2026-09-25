import { describe, expect, it, vi } from 'vitest';
import { loadDesignRunReviewArtifact } from '@/features/design-agent/review/reviewArtifact';
import { designRunApprovalReviewGate } from '@/features/design-agent/ui/reviewArtifactState';
import { reviewFixture } from './_reviewFixtures';
import { digest } from './_eventFixtures';

describe('Verified materialized design review', () => {
  it('loads authenticated content for the exact proposal and approves without invented category artifacts', async () => {
    const { artifact, view, response, presentedPreview } = reviewFixture();
    const loaded = await loadDesignRunReviewArtifact(
      { readRunArtifact: vi.fn(async () => response) },
      view,
      new AbortController().signal,
    );
    expect(loaded).toEqual(artifact);
    expect(
      designRunApprovalReviewGate(
        view.reviewArtifacts,
        {
          status: 'READY',
          artifact: loaded,
          artifactHash: response.artifactHash,
        },
        view,
        presentedPreview,
      ).approvable,
    ).toBe(true);
  });

  it('never approves from artifact identities alone', () => {
    const { view } = reviewFixture();
    expect(
      designRunApprovalReviewGate(view.reviewArtifacts, undefined, view)
        .approvable,
    ).toBe(false);
  });

  it('rejects a modified body even when the transport repeats the expected digest', async () => {
    const { view, response } = reviewFixture();
    await expect(
      loadDesignRunReviewArtifact(
        {
          readRunArtifact: vi.fn(async () => ({
            ...response,
            body: Buffer.from('tampered').toString('base64'),
          })),
        },
        view,
        new AbortController().signal,
      ),
    ).rejects.toThrow('verified');
  });

  it('invalidates an already loaded review when the evaluated proposal changes', () => {
    const { view, artifact, response } = reviewFixture();
    expect(
      designRunApprovalReviewGate(
        view.reviewArtifacts,
        { status: 'READY', artifact, artifactHash: response.artifactHash },
        { ...view, fences: { ...view.fences, candidateHash: digest('9') } },
      ).approvable,
    ).toBe(false);
  });

  it('rejects a body from a different transaction despite matching candidate and artifact hashes', async () => {
    const { view, response } = reviewFixture();
    if (view.pendingInteraction?.kind !== 'APPROVAL')
      throw new Error('Expected approval fixture');
    const moved = {
      ...view,
      pendingInteraction: {
        ...view.pendingInteraction,
        transactionHash: digest('9'),
      },
    };
    await expect(
      loadDesignRunReviewArtifact(
        { readRunArtifact: vi.fn(async () => response) },
        moved,
        new AbortController().signal,
      ),
    ).rejects.toThrow('changed');
  });
});

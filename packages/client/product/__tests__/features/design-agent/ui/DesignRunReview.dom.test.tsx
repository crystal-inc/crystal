import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { DesignRunReview } from '@/features/design-agent/ui/DesignRunReview';
import { reviewFixture } from '../_reviewFixtures';

afterEach(cleanup);

it('collapses passed technical checks while keeping unresolved checks and the real changes visible', () => {
  const fixture = reviewFixture();
  render(
    <DesignRunReview
      review={null}
      reviewArtifacts={fixture.view.reviewArtifacts}
      reviewState={{
        status: 'READY',
        artifact: {
          ...fixture.artifact,
          review: {
            ...fixture.artifact.review,
            validation: [
              {
                construct: 'Geometry',
                status: 'PASS',
                detail: 'Bounds are valid.',
              },
              {
                construct: 'Contrast',
                status: 'FAIL',
                detail: 'Increase text contrast.',
              },
              {
                construct: 'Requirement',
                status: 'MANUAL_REVIEW',
                detail: 'Confirm the requested detail.',
              },
            ],
          },
        },
        artifactHash: fixture.response.artifactHash,
      }}
      previewState={fixture.presentedPreview}
    />,
  );
  const summary = screen.getByText('1 check passed');
  const disclosure = summary.closest('details');
  expect(disclosure).not.toBeNull();
  expect(disclosure?.hasAttribute('open')).toBe(false);
  expect(within(disclosure!).getByText('Bounds are valid.')).toBeTruthy();
  expect(
    screen.getByText('Increase text contrast.').closest('details'),
  ).toBeNull();
  expect(
    screen.getByText('Confirm the requested detail.').closest('details'),
  ).toBeNull();
  expect(screen.getByText('Add a rectangle to the current page.')).toBeTruthy();
  expect(
    screen.getByText('1 affected layer · 0 protected layers'),
  ).toBeTruthy();
});

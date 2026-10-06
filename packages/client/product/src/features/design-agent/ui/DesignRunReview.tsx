import { DesignRunPreview } from './DesignRunPreview';
import type { ReactNode } from 'react';
import type { ReviewArtifactRefsV1 } from '@repo/api-contracts';
import { Button } from '@repo/ui-kit/buttons/Button';
import type { DesignRunReviewDataV2, DesignRunReviewStateV2 } from './types';

export interface DesignRunReviewProps {
  review: DesignRunReviewDataV2 | null;
  reviewArtifacts: ReviewArtifactRefsV1 | null;
  reviewState?: DesignRunReviewStateV2;
  previewState?: import('./types').DesignRunPreviewStateV2;
  onRetry?(): void;
  onPreviewPresented?(sceneHash: string): void;
  onPreviewFailed?(sceneHash: string): void;
}
function ReviewSection({
  title,
  children,
}: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <section className='space-y-2 border-t border-app-line pt-3'>
      <h4 className='font-medium'>{title}</h4>
      {children}
    </section>
  );
}
const validationLabels = {
  PASS: 'Passed',
  FAIL: 'Needs changes',
  UNKNOWN: 'Not verified',
  ERROR: 'Could not check',
  MANUAL_REVIEW: 'Needs your review',
};

export function DesignRunReview({
  reviewState,
  previewState,
  onPreviewPresented,
  onPreviewFailed,
  onRetry,
}: DesignRunReviewProps) {
  const review =
    reviewState?.status === 'READY' ? reviewState.artifact.review : null;
  if (reviewState?.status !== 'READY' || review === null)
    return (
      <section
        aria-label='Candidate and decision review'
        className='space-y-2 text-label'
      >
        <h3 className='font-medium'>Review changes</h3>
        <p
          role={reviewState?.status === 'FAILED' ? 'alert' : 'status'}
          className='text-foreground-secondary'
        >
          {reviewState?.status === 'FAILED'
            ? reviewState.message
            : reviewState?.status === 'LOADING'
              ? 'Loading the verified review…'
              : 'The review is not ready yet. Approval will be available after the changes are verified.'}
        </p>
        {reviewState?.status === 'FAILED' && onRetry ? (
          <Button onClick={onRetry}>Retry review</Button>
        ) : null}
      </section>
    );
  const passedChecks =
    review.validation?.filter((item) => item.status === 'PASS') ?? [];
  const unresolvedChecks =
    review.validation?.filter((item) => item.status !== 'PASS') ?? [];
  const checks = (items: typeof passedChecks) => (
    <ul className='space-y-2'>
      {items.map((item) => (
        <li key={item.construct}>
          <div className='flex items-baseline justify-between gap-3'>
            <span>{item.construct}</span>
            <span className='text-foreground-secondary'>
              {validationLabels[item.status]}
            </span>
          </div>
          <p className='text-foreground-secondary'>{item.detail}</p>
        </li>
      ))}
    </ul>
  );
  return (
    <section
      aria-label='Candidate and decision review'
      className='space-y-3 text-label'
    >
      <h3 className='text-title font-medium'>Review changes</h3>
      <DesignRunPreview
        state={previewState}
        onPresented={onPreviewPresented}
        onFailed={onPreviewFailed}
        onRetry={onRetry}
      />
      {review.candidateDifferences?.length ? (
        <ul className='space-y-1'>
          {review.candidateDifferences.map((item) => (
            <li key={item.candidateId}>{item.summary}</li>
          ))}
        </ul>
      ) : null}
      {review.semanticDiff ? (
        <ReviewSection title='What will change'>
          <ul className='space-y-2'>
            {review.semanticDiff.map((item) => (
              <li key={item.operationId}>
                <p className='font-medium'>{item.target}</p>
                <p className='text-foreground-secondary'>{item.summary}</p>
              </li>
            ))}
          </ul>
        </ReviewSection>
      ) : null}
      {review.scope ? (
        <ReviewSection title='Scope'>
          <p className='text-foreground-secondary'>
            {review.scope.affectedEntityIds.length} affected{' '}
            {review.scope.affectedEntityIds.length === 1 ? 'layer' : 'layers'} ·{' '}
            {review.scope.protectedEntityIds.length} protected{' '}
            {review.scope.protectedEntityIds.length === 1 ? 'layer' : 'layers'}
          </p>
          <details>
            <summary className='cursor-pointer text-foreground-secondary'>
              Inspect affected layers
            </summary>
            <p className='mt-2 break-words'>
              {review.scope.affectedEntityIds.join(', ') || 'None'}
            </p>
            {review.scope.protectedEntityIds.length ? (
              <p className='mt-1 break-words'>
                Protected: {review.scope.protectedEntityIds.join(', ')}
              </p>
            ) : null}
          </details>
        </ReviewSection>
      ) : null}
      {passedChecks.length > 0 || unresolvedChecks.length > 0 ? (
        <ReviewSection title='Checks'>
          {unresolvedChecks.length > 0 ? checks(unresolvedChecks) : null}
          {passedChecks.length > 0 ? (
            <details>
              <summary className='cursor-pointer text-foreground-secondary focus-visible:outline-foreground'>
                {passedChecks.length}{' '}
                {passedChecks.length === 1 ? 'check' : 'checks'} passed
              </summary>
              <div className='mt-3'>{checks(passedChecks)}</div>
            </details>
          ) : null}
        </ReviewSection>
      ) : null}
      {review.provenance?.length ? (
        <ReviewSection title='References used'>
          {review.provenance.some((item) => item.status !== 'VERIFIED') ? (
            <ul className='space-y-1'>
              {review.provenance
                .filter((item) => item.status !== 'VERIFIED')
                .map((item) => (
                  <li key={item.referenceId}>{item.use} · Requires review</li>
                ))}
            </ul>
          ) : null}
          {review.provenance.some((item) => item.status === 'VERIFIED') ? (
            <details>
              <summary className='cursor-pointer text-foreground-secondary'>
                Inspect verified references
              </summary>
              <ul className='mt-2 space-y-1'>
                {review.provenance
                  .filter((item) => item.status === 'VERIFIED')
                  .map((item) => (
                    <li key={item.referenceId}>{item.use}</li>
                  ))}
              </ul>
            </details>
          ) : null}
        </ReviewSection>
      ) : null}
      {review.budget ? (
        <ReviewSection title='Cost'>
          <p className='text-foreground-secondary'>
            {review.budget.status === 'KNOWN'
              ? `${review.budget.spent} / ${review.budget.budget} ${review.budget.currency}`
              : review.budget.reason}
          </p>
        </ReviewSection>
      ) : null}
      {review.advisoryAestheticEvidence?.length ? (
        <ReviewSection title='Visual considerations'>
          <ul>
            {review.advisoryAestheticEvidence.map((item) => (
              <li key={item.evidenceId}>
                <p>{item.label} · Advisory</p>
                <p className='text-foreground-secondary'>{item.detail}</p>
              </li>
            ))}
          </ul>
        </ReviewSection>
      ) : null}
    </section>
  );
}

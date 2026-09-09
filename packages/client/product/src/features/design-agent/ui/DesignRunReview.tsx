import type { ReactNode } from 'react';
import type { ReviewArtifactRefsV1 } from '@repo/api-contracts';
import { DesignRunValidation, UnknownReviewFact } from './DesignRunValidation';
import { designRunReviewFactStates } from './reviewArtifactState';
import type { DesignRunReviewDataV2 } from './types';

export interface DesignRunReviewProps {
  review: DesignRunReviewDataV2 | null;
  /**
   * The server's own statement of which review bodies exist. It is rendered
   * whether or not a body was fetched, because a fact the server did not
   * publish must be visible as UNKNOWN rather than as an empty section.
   */
  reviewArtifacts: ReviewArtifactRefsV1 | null;
}

function ReviewSection({
  title,
  children,
}: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <section className='space-y-1 rounded-md border border-app-line px-3 py-2'>
      <h4 className='font-medium text-foreground'>{title}</h4>
      {children}
    </section>
  );
}

function EmptyFact({ label }: Readonly<{ label: string }>) {
  return <p className='text-foreground-secondary'>{label}</p>;
}

export function DesignRunReview({
  review,
  reviewArtifacts,
}: DesignRunReviewProps) {
  const factStates = designRunReviewFactStates(reviewArtifacts);
  return (
    <section
      aria-label='Candidate and decision review'
      className='space-y-2 text-label'
    >
      <h3 className='text-title font-medium text-foreground'>
        Candidate and decision review
      </h3>

      <ReviewSection title='Server review artifacts'>
        <ul aria-label='Server review artifacts' className='space-y-1'>
          {factStates.map((state) => (
            <li key={state.fact}>
              <span className='font-medium'>{state.label}</span>{' '}
              {state.status === 'UNKNOWN' ? (
                <UnknownReviewFact />
              ) : (
                <span className='break-all text-foreground-secondary'>
                  {state.ref.artifactId} · {state.ref.artifactHash}
                </span>
              )}
            </li>
          ))}
        </ul>
      </ReviewSection>

      <ReviewSection title='Direction axes'>
        {review?.directionAxes === undefined ? (
          <UnknownReviewFact />
        ) : review.directionAxes.length === 0 ? (
          <EmptyFact label='No direction axes reported.' />
        ) : (
          <ul className='space-y-1'>
            {review.directionAxes.map((axis) => (
              <li key={axis.name}>
                <span className='font-medium'>{axis.name}</span>
                <ul className='pl-3 text-foreground-secondary'>
                  {axis.candidateValues.map((candidate) => (
                    <li key={`${axis.name}:${candidate.candidateId}`}>
                      {candidate.candidateId}: {candidate.value}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </ReviewSection>

      <ReviewSection title='Candidate differences'>
        {review?.candidateDifferences === undefined ? (
          <UnknownReviewFact />
        ) : review.candidateDifferences.length === 0 ? (
          <EmptyFact label='No candidate differences reported.' />
        ) : (
          <ul>
            {review.candidateDifferences.map((candidate) => (
              <li key={candidate.candidateId}>
                <span className='font-medium'>{candidate.candidateId}</span>:{' '}
                {candidate.summary}
              </li>
            ))}
          </ul>
        )}
      </ReviewSection>

      <ReviewSection title='Semantic diff'>
        {review?.semanticDiff === undefined ? (
          <UnknownReviewFact />
        ) : review.semanticDiff.length === 0 ? (
          <EmptyFact label='No semantic operations reported.' />
        ) : (
          <ul className='space-y-1'>
            {review.semanticDiff.map((operation) => (
              <li key={operation.operationId}>
                <span className='font-medium'>{operation.operationKind}</span>{' '}
                {operation.target} · {operation.summary}
              </li>
            ))}
          </ul>
        )}
      </ReviewSection>

      <ReviewSection title='Affected and protected scope'>
        {review?.scope === undefined ? (
          <UnknownReviewFact />
        ) : (
          <dl className='grid grid-cols-[auto_1fr] gap-x-2'>
            <dt>Affected</dt>
            <dd>{review.scope.affectedEntityIds.join(', ') || 'None'}</dd>
            <dt>Protected</dt>
            <dd>{review.scope.protectedEntityIds.join(', ') || 'None'}</dd>
          </dl>
        )}
      </ReviewSection>

      <ReviewSection title='Validation vector'>
        <DesignRunValidation items={review?.validation} />
      </ReviewSection>

      <ReviewSection title='Provenance and reference use'>
        {review?.provenance === undefined ? (
          <UnknownReviewFact />
        ) : review.provenance.length === 0 ? (
          <EmptyFact label='No references used.' />
        ) : (
          <ul>
            {review.provenance.map((item) => (
              <li key={item.referenceId}>
                {item.referenceId} · {item.status} · {item.use}
              </li>
            ))}
          </ul>
        )}
      </ReviewSection>

      <ReviewSection title='Budget and cost'>
        {review?.budget === undefined ? (
          <UnknownReviewFact />
        ) : review.budget.status === 'UNKNOWN' ? (
          <p>UNKNOWN · {review.budget.reason}</p>
        ) : (
          <p>
            {review.budget.spent} / {review.budget.budget}{' '}
            {review.budget.currency}
          </p>
        )}
      </ReviewSection>

      <ReviewSection title='Approval bindings'>
        {review?.approval === undefined ? (
          <UnknownReviewFact />
        ) : (
          <dl className='grid grid-cols-[auto_1fr] gap-x-2 break-all'>
            <dt>Authority</dt>
            <dd>{review.approval.authority}</dd>
            <dt>Approval</dt>
            <dd>{review.approval.approvalId}</dd>
            <dt>Approval hash</dt>
            <dd>{review.approval.approvalHash}</dd>
            <dt>Evaluation</dt>
            <dd>{review.approval.evaluationId}</dd>
            <dt>Transaction hash</dt>
            <dd>{review.approval.transactionHash}</dd>
            <dt>Expires</dt>
            <dd>{review.approval.expiresAt}</dd>
          </dl>
        )}
      </ReviewSection>

      {review?.advisoryAestheticEvidence === undefined ? null : (
        <ReviewSection title='Advisory aesthetic evidence'>
          {review.advisoryAestheticEvidence.length === 0 ? (
            <EmptyFact label='No advisory aesthetic evidence reported.' />
          ) : (
            <ul className='space-y-1'>
              {review.advisoryAestheticEvidence.map((item) => (
                <li key={item.evidenceId}>
                  <span className='font-medium'>{item.label}</span> ·{' '}
                  {item.status}
                  <div className='text-foreground-secondary'>{item.detail}</div>
                </li>
              ))}
            </ul>
          )}
        </ReviewSection>
      )}
    </section>
  );
}

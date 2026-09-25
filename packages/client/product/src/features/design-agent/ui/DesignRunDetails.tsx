import type { RollbackResultV1 } from '@repo/api-contracts';
import type { DesignRunViewStateV2 } from '../runtime/designRunReducer';

export interface DesignRunDetailsProps {
  view: DesignRunViewStateV2;
}

export function DesignRunDetails({ view }: DesignRunDetailsProps) {
  return (
    <details className='rounded-md border border-app-line px-3 py-2 text-label'>
      <summary className='cursor-pointer font-medium text-foreground'>
        Run details
      </summary>
      <dl className='mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-foreground-secondary'>
        <dt>Run</dt>
        <dd className='break-all'>{view.runId}</dd>
        <dt>Request</dt>
        <dd className='break-all'>{view.requestId}</dd>
        <dt>Durable sequence</dt>
        <dd>{view.lastDurableSequence}</dd>
        <dt>Candidate count</dt>
        <dd>{view.candidateIds.length}</dd>
        <dt>Canonical commit</dt>
        <dd>{view.authoritativeCommit?.commitId ?? 'Not persisted'}</dd>
        <dt>Terminal outcome</dt>
        <dd>{view.outcome?.code ?? 'Not terminal'}</dd>
        <dt>Recovery options</dt>
        <dd>{view.outcome?.recoveryOptions.join(', ') || 'None'}</dd>
      </dl>
      {view.rollback === null ? null : (
        <div className='mt-2 border-t border-app-line pt-2'>
          <h4 className='font-medium text-foreground'>Rollback details</h4>
          {view.rollback.kind === 'PENDING' ? (
            <p>
              Pending request {view.rollback.rollbackRequestId} for transaction{' '}
              {view.rollback.originalTransactionId}
            </p>
          ) : (
            <RollbackResultDetails result={view.rollback.result} />
          )}
        </div>
      )}
    </details>
  );
}

function RollbackResultDetails({
  result,
}: Readonly<{
  result: RollbackResultV1;
}>) {
  switch (result.kind) {
    case 'COMMITTED':
      return (
        <p>
          Transaction {result.rollbackTransactionId} · canonical version{' '}
          {result.canonicalDocumentVersion}
        </p>
      );
    case 'PARTIAL_COMPENSATION':
      return (
        <p>
          Compensation receipts: {result.compensationReceiptIds.join(', ')}
          {' · '}Residual effects: {result.residualEffectIds.join(', ')}
        </p>
      );
    case 'CONFLICT':
      return <p>Conflict {result.conflictId}</p>;
    case 'IMPOSSIBLE':
      return (
        <p>Irreversible effects: {result.irreversibleEffectIds.join(', ')}</p>
      );
    case 'INDETERMINATE':
      return <p>Reconciliation {result.reconciliationId}</p>;
    case 'ALREADY_REVERSED':
      return <p>Transaction {result.rollbackTransactionId}</p>;
    case 'DENIED':
      return <p>Reason: {result.reason}</p>;
    default:
      return assertNever(result);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unhandled rollback result: ${JSON.stringify(value)}`);
}

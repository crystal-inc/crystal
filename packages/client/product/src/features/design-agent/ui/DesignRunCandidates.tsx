import { useState } from 'react';
import type { RunCommandKindV1 } from '@repo/api-contracts';
import type { DesignRunViewStateV2 } from '../designRunReducer';
import type {
  DesignRunCommandAvailabilityV2,
  DesignRunCommandIntentV2,
} from '../designRunSession';
import type { DesignRunPartialAcceptanceV2 } from './types';

export interface DesignRunCandidatesProps {
  view: DesignRunViewStateV2;
  allowedCommands: ReadonlySet<RunCommandKindV1>;
  partialAcceptance: DesignRunPartialAcceptanceV2 | undefined;
  disabled: boolean;
  dispatch(intent: DesignRunCommandIntentV2): Promise<void>;
  availability(
    intent: DesignRunCommandIntentV2,
  ): DesignRunCommandAvailabilityV2;
}

function sorted(values: Iterable<string>): string[] {
  return [...values].sort((left, right) => left.localeCompare(right));
}

function dependencyClosure(
  selectedIds: ReadonlySet<string>,
  graph: DesignRunPartialAcceptanceV2,
): Readonly<{
  operationIds: readonly string[];
  missingDependencyIds: readonly string[];
}> {
  const byId = new Map(
    graph.operations.map((operation) => [operation.operationId, operation]),
  );
  const closure = new Set(selectedIds);
  const missing = new Set<string>();
  const pending = [...selectedIds];

  while (pending.length > 0) {
    const operationId = pending.pop();
    if (operationId === undefined) continue;
    const operation = byId.get(operationId);
    if (operation === undefined) {
      missing.add(operationId);
      continue;
    }
    for (const dependencyId of operation.dependencyIds) {
      if (!byId.has(dependencyId)) {
        missing.add(dependencyId);
        continue;
      }
      if (!closure.has(dependencyId)) {
        closure.add(dependencyId);
        pending.push(dependencyId);
      }
    }
  }

  return {
    operationIds: sorted(closure),
    missingDependencyIds: sorted(missing),
  };
}

function matchingPatch(
  graph: DesignRunPartialAcceptanceV2,
  operationIds: readonly string[],
) {
  const key = operationIds.join('\u0000');
  return graph.exactPatches.find(
    (patch) => sorted(patch.operationIds).join('\u0000') === key,
  );
}

export function DesignRunCandidates({
  view,
  allowedCommands,
  partialAcceptance,
  disabled,
  dispatch,
  availability,
}: DesignRunCandidatesProps) {
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const closure =
    partialAcceptance === undefined
      ? null
      : dependencyClosure(selectedIds, partialAcceptance);
  const patch =
    partialAcceptance === undefined || closure === null
      ? undefined
      : matchingPatch(partialAcceptance, closure.operationIds);
  const selectedDirectly = selectedIds;
  const closureAdditions =
    partialAcceptance?.operations.filter(
      (operation) =>
        closure?.operationIds.includes(operation.operationId) === true &&
        !selectedDirectly.has(operation.operationId),
    ) ?? [];
  const exclusions =
    partialAcceptance?.operations.filter(
      (operation) =>
        closure?.operationIds.includes(operation.operationId) !== true,
    ) ?? [];

  const toggle = (operationId: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(operationId)) next.delete(operationId);
      else next.add(operationId);
      return next;
    });
  };

  const showCandidates = allowedCommands.has('SELECT_CANDIDATE');
  const showAcceptAll = allowedCommands.has('ACCEPT_ALL');
  const showPartial = allowedCommands.has('ACCEPT_PARTIAL');
  if (!showCandidates && !showAcceptAll && !showPartial) return null;

  return (
    <section
      aria-label='Candidate selection'
      className='space-y-2 rounded-md border border-app-line px-3 py-2 text-label'
    >
      <h3 className='font-medium text-foreground'>Candidates</h3>
      {showCandidates ? (
        view.candidateIds.length === 0 ? (
          <p className='text-foreground-secondary'>
            No server candidates advertised.
          </p>
        ) : (
          <div className='flex flex-wrap gap-2'>
            {view.candidateIds.map((candidateId) =>
              (() => {
                const intent = {
                  kind: 'SELECT_CANDIDATE' as const,
                  candidateId,
                };
                const binding = availability(intent);
                return (
                  <button
                    key={candidateId}
                    type='button'
                    disabled={disabled || !binding.enabled}
                    title={binding.enabled ? undefined : binding.reason}
                    onClick={() => dispatch(intent)}
                    className='rounded border border-app-line px-2 py-1 focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50'
                    aria-label={`Select candidate ${candidateId}`}
                  >
                    Select {candidateId}
                  </button>
                );
              })(),
            )}
          </div>
        )
      ) : null}

      {showAcceptAll
        ? (() => {
            const intent = { kind: 'ACCEPT_ALL' as const };
            const binding = availability(intent);
            return (
              <button
                type='button'
                disabled={disabled || !binding.enabled}
                title={binding.enabled ? undefined : binding.reason}
                onClick={() => dispatch(intent)}
                className='rounded bg-foreground px-2 py-1 text-app-surface focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50'
                aria-label='Accept all candidate operations'
              >
                Accept all
              </button>
            );
          })()
        : null}

      {showPartial ? (
        partialAcceptance === undefined ? (
          <p className='text-foreground-secondary'>
            Partial acceptance UNKNOWN · dependency graph not provided by
            server.
          </p>
        ) : (
          <div className='space-y-2'>
            <fieldset className='space-y-1'>
              <legend className='font-medium'>Select operations</legend>
              {partialAcceptance.operations.map((operation) => (
                <label key={operation.operationId} className='flex gap-2'>
                  <input
                    type='checkbox'
                    checked={selectedIds.has(operation.operationId)}
                    disabled={disabled}
                    onChange={() => toggle(operation.operationId)}
                  />
                  {operation.label}
                </label>
              ))}
            </fieldset>
            <p>
              Closure additions:{' '}
              {closureAdditions
                .map((operation) => operation.label)
                .join(', ') || 'None'}
            </p>
            <p>
              Excluded:{' '}
              {exclusions.map((operation) => operation.label).join(', ') ||
                'None'}
            </p>
            {closure?.missingDependencyIds.length === 0 ? null : (
              <p role='alert'>
                Missing dependencies: {closure?.missingDependencyIds.join(', ')}
              </p>
            )}
            <p className='break-all text-foreground-secondary'>
              Exact patch hash: {patch?.acceptedPatchHash ?? 'Not advertised'}
            </p>
            <button
              type='button'
              title={
                patch === undefined || closure === null
                  ? undefined
                  : (() => {
                      const binding = availability({
                        kind: 'ACCEPT_PARTIAL',
                        acceptedOperationIds: closure.operationIds,
                        acceptedPatchHash: patch.acceptedPatchHash,
                      });
                      return binding.enabled ? undefined : binding.reason;
                    })()
              }
              disabled={
                disabled ||
                closure === null ||
                closure.operationIds.length === 0 ||
                closure.missingDependencyIds.length > 0 ||
                patch === undefined ||
                (closure !== null &&
                  patch !== undefined &&
                  !availability({
                    kind: 'ACCEPT_PARTIAL',
                    acceptedOperationIds: closure.operationIds,
                    acceptedPatchHash: patch.acceptedPatchHash,
                  }).enabled)
              }
              onClick={() => {
                if (closure === null || patch === undefined) return;
                void dispatch({
                  kind: 'ACCEPT_PARTIAL',
                  acceptedOperationIds: closure.operationIds,
                  acceptedPatchHash: patch.acceptedPatchHash,
                });
              }}
              className='rounded bg-foreground px-2 py-1 text-app-surface focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50'
              aria-label='Accept selected operations'
            >
              Accept selected operations
            </button>
          </div>
        )
      ) : null}
    </section>
  );
}

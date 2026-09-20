import { useState, useSyncExternalStore } from 'react';
import type { DesignRunSessionV2 } from '@/features/design-agent/runtime/designRunSession';
import type { DesignRunPanelProps } from '@/features/design-agent/ui/DesignRunPanel';
import type { WorkspaceHeadSnapshotV1 } from '@/features/editor/core/workspace/workspaceHead';

/** Client facts identify the run; the server command reads its durable evidence. */
export function DesignRunDiagnostics({
  session,
  startReadiness,
  documentHead,
}: {
  session: Pick<DesignRunSessionV2, 'subscribe' | 'getState'>;
  startReadiness?: DesignRunPanelProps['startReadiness'];
  documentHead?: WorkspaceHeadSnapshotV1;
}) {
  const state = useSyncExternalStore(
    session.subscribe,
    session.getState,
    session.getState,
  );
  const [copyResult, setCopyResult] = useState<{
    report: string;
    success: boolean;
  } | null>(null);
  const view = state.viewState;
  const runId = state.runId ?? view?.runId ?? null;
  // Quote even server-issued identifiers before suggesting a shell command.
  const serverCommand =
    runId === null
      ? null
      : `pnpm --filter server design-agent:diagnose -- --run-id '${runId.replaceAll("'", "'\\''")}' --env-file .env.example`;
  const report = JSON.stringify(
    {
      schemaVersion: 1,
      scope: state.scope,
      runId,
      phase: state.phase,
      connectionStatus: state.connectionStatus,
      viewReady: state.viewReady,
      startReadiness: startReadiness?.status ?? null,
      documentHead: documentHead
        ? {
            connectivity: documentHead.connectivity,
            generation: documentHead.generation,
            serverSequence: documentHead.serverSequence,
            stateHash: documentHead.stateHash,
          }
        : null,
      serverStatus: view?.status ?? null,
      durableSequence: view?.lastDurableSequence ?? null,
      outcome: view?.outcome?.code ?? null,
      completion:
        view?.outcome?.code === 'LIVE_APPLIED'
          ? view.outcome.payload.completion
          : null,
      stopReason:
        view?.outcome?.code === 'LIVE_APPLIED'
          ? view.outcome.payload.stopReason
          : null,
      canonicalVersionChanged:
        view?.outcome?.derivedCanonicalVersionChanged ?? null,
      diagnosticIds: view?.outcome?.diagnosticIds ?? [],
      recoveryOptions: view?.outcome?.recoveryOptions ?? [],
      serverCommand,
    },
    null,
    2,
  );
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(report);
      setCopyResult({ report, success: true });
    } catch {
      setCopyResult({ report, success: false });
    }
  };

  return (
    <section
      aria-label='AI run diagnostics'
      className='space-y-2 border-b border-border p-3 text-label'
    >
      <div className='flex items-center justify-between gap-2'>
        <h3 className='font-medium'>AI diagnostics</h3>
        <button
          type='button'
          onClick={() => void copy()}
          className='rounded border border-border px-2 py-1'
        >
          Copy diagnostic JSON
        </button>
      </div>
      <p className='break-all'>Run: {runId ?? 'Not started'}</p>
      <p>
        Session: {state.phase} · Connection:{' '}
        {state.connectionStatus ?? 'Not connected'}
      </p>
      {view?.outcome?.diagnosticIds.length ? (
        <ul className='list-inside list-disc break-all'>
          {view.outcome.diagnosticIds.map((id, index) => (
            <li key={`${index}:${id}`}>{id}</li>
          ))}
        </ul>
      ) : null}
      {serverCommand ? (
        <details>
          <summary className='cursor-pointer'>
            Read server diagnostics (local development)
          </summary>
          <pre className='mt-2 whitespace-pre-wrap break-all select-text'>
            {serverCommand}
          </pre>
          <p className='mt-1 text-foreground-muted'>
            Run from this checkout. Reads stored evidence without retrying
            generation.
          </p>
        </details>
      ) : null}
      {copyResult?.report === report ? (
        <p role='status'>
          {copyResult.success
            ? 'Diagnostic JSON copied.'
            : 'Clipboard unavailable. Select the report below to copy it.'}
        </p>
      ) : null}
      <details open={copyResult?.report === report && !copyResult.success}>
        <summary className='cursor-pointer'>Diagnostic JSON</summary>
        <pre className='mt-2 whitespace-pre-wrap break-all select-text'>
          {report}
        </pre>
      </details>
    </section>
  );
}

import { useSyncExternalStore } from 'react';
import {
  candidateRenderCoordinator,
  serializeCandidateRenderStatus,
} from './candidateRenderCoordinator';
import type { CandidateRenderE2EScenario } from './buildCandidateRenderCorpus';

export const CANDIDATE_RENDER_E2E_BRIDGE_MARKER =
  '__CANDIDATE_RENDER_E2E_BRIDGE_V1__';

const CONTROLS = Object.freeze([
  {
    scenario: 'capability-corpus',
    label: 'Render candidate capability corpus',
  },
  {
    scenario: 'missing-font-readiness',
    label: 'Render candidate missing-font readiness',
  },
] satisfies readonly {
  readonly scenario: CandidateRenderE2EScenario;
  readonly label: string;
}[]);

export function CandidateRenderE2EBridge() {
  const snapshot = useSyncExternalStore(
    candidateRenderCoordinator.subscribe,
    candidateRenderCoordinator.getSnapshot,
  );
  const serializedStatus = serializeCandidateRenderStatus(snapshot.status);

  return (
    <div
      data-candidate-render-e2e={CANDIDATE_RENDER_E2E_BRIDGE_MARKER}
      className='fixed bottom-2 left-[248px] z-[2147483647] flex opacity-[0.01]'
    >
      {CONTROLS.map(({ scenario, label }) => (
        <button
          key={scenario}
          type='button'
          aria-label={label}
          className='size-1 shrink-0 border-0 p-0'
          onClick={() => {
            void candidateRenderCoordinator.request(scenario).catch(() => {
              // The coordinator converts ordinary failures into its bounded
              // status channel; avoid a second unhandled-rejection transport.
            });
          }}
        />
      ))}
      <output
        role='status'
        aria-label='Candidate render status'
        aria-valuetext={serializedStatus}
        className='sr-only'
      >
        {serializedStatus}
      </output>
      {snapshot.chunks.map((chunk, index) => (
        <output
          key={`${snapshot.status.runId}:${index}`}
          role='status'
          aria-label={`Candidate render PNG run ${snapshot.status.runId} chunk ${index}`}
          aria-valuetext={chunk}
          className='sr-only'
        >
          {chunk}
        </output>
      ))}
    </div>
  );
}

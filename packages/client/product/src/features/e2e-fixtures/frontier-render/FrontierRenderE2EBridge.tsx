import { useSyncExternalStore } from 'react';
import {
  frontierRenderCoordinator,
  serializeFrontierRenderStatus,
} from './frontierRenderCoordinator';
import type { FrontierRenderE2EScenario } from './buildFrontierRenderCorpus';

export const FRONTIER_RENDER_E2E_BRIDGE_MARKER =
  '__FRONTIER_RENDER_E2E_BRIDGE_V1__';

const CONTROLS = Object.freeze([
  {
    scenario: 'capability-corpus',
    label: 'Render frontier capability corpus',
  },
  {
    scenario: 'missing-font-readiness',
    label: 'Render frontier missing-font readiness',
  },
] satisfies readonly {
  readonly scenario: FrontierRenderE2EScenario;
  readonly label: string;
}[]);

export function FrontierRenderE2EBridge() {
  const snapshot = useSyncExternalStore(
    frontierRenderCoordinator.subscribe,
    frontierRenderCoordinator.getSnapshot,
  );
  const serializedStatus = serializeFrontierRenderStatus(snapshot.status);

  return (
    <div
      data-frontier-render-e2e={FRONTIER_RENDER_E2E_BRIDGE_MARKER}
      className='fixed bottom-2 left-[248px] z-[2147483647] flex opacity-[0.01]'
    >
      {CONTROLS.map(({ scenario, label }) => (
        <button
          key={scenario}
          type='button'
          aria-label={label}
          className='size-1 shrink-0 border-0 p-0'
          onClick={() => {
            void frontierRenderCoordinator.request(scenario).catch(() => {
              // The coordinator converts ordinary failures into its bounded
              // status channel; avoid a second unhandled-rejection transport.
            });
          }}
        />
      ))}
      <output
        role='status'
        aria-label='Frontier render status'
        aria-valuetext={serializedStatus}
        className='sr-only'
      >
        {serializedStatus}
      </output>
      {snapshot.chunks.map((chunk, index) => (
        <output
          key={`${snapshot.status.runId}:${index}`}
          role='status'
          aria-label={`Frontier render PNG run ${snapshot.status.runId} chunk ${index}`}
          aria-valuetext={chunk}
          className='sr-only'
        >
          {chunk}
        </output>
      ))}
    </div>
  );
}

import { useSyncExternalStore } from 'react';
import {
  getCurrentCanvasEngine,
  subscribeCurrentCanvasEngine,
} from '@/features/editor/core/engine/currentCanvasEngine';
import { FIXTURE_ENTRIES } from './fixtureCatalog';
import { resetCoordinator } from './productionReset';

export function E2EResetControls() {
  const status = useSyncExternalStore(
    resetCoordinator.subscribe,
    resetCoordinator.getSnapshot,
  );
  const engine = useSyncExternalStore(
    subscribeCurrentCanvasEngine,
    getCurrentCanvasEngine,
  );
  const reportedStatus =
    status.state === 'idle'
      ? { ...status, engineId: engine?.id ?? null }
      : status;
  const serializedStatus = JSON.stringify(reportedStatus);

  return (
    <>
      <div
        aria-label="E2E reset controls"
        className="fixed bottom-0 right-0 z-[2147483647] flex opacity-[0.01]"
      >
        {FIXTURE_ENTRIES.map((entry) => (
          <button
            key={entry.id}
            type="button"
            aria-label={`Reset E2E fixture: ${entry.id}`}
            className="size-1 shrink-0 border-0 p-0"
            onClick={() => {
              void resetCoordinator.request(entry.id).catch(() => {
                // The coordinator publishes the typed failure through the status
                // output; avoid a second unhandled-rejection transport.
              });
            }}
          />
        ))}
      </div>
      <output
        role="status"
        aria-label="E2E reset status"
        aria-valuetext={serializedStatus}
        className="sr-only"
      >
        {serializedStatus}
      </output>
    </>
  );
}

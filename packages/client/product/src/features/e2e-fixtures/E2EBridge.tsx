import { useRef, useSyncExternalStore } from "react";
import { useRendererStatus } from "@/features/editor/core/hooks/useRendererStatus";
import {
  getCurrentCanvasEngine,
  subscribeCurrentCanvasEngine,
} from "@/features/editor/core/engine/currentCanvasEngine";
import { getClientHost, type RendererHost } from "@/platform";
import {
  E2E_SCENARIO_ENTRIES,
  INITIAL_E2E_SCENARIO,
  parseE2EViewportPrecondition,
} from "./scenarioCatalog";
import { resetCoordinator } from "./reset";

const READY_LABELS = {
  wasm: "Canvas renderer: WASM",
  native: "Canvas renderer: Metal",
} as const satisfies Record<RendererHost["kind"], string>;

export function E2EBridge() {
  const viewportInputRef = useRef<HTMLInputElement>(null);
  const rendererStatus = useRendererStatus();
  const resetStatus = useSyncExternalStore(
    resetCoordinator.subscribe,
    resetCoordinator.getSnapshot,
  );
  const engine = useSyncExternalStore(
    subscribeCurrentCanvasEngine,
    getCurrentCanvasEngine,
  );
  const rendererLabel =
    rendererStatus.kind === "ready"
      ? READY_LABELS[getClientHost().renderer.kind]
      : rendererStatus.kind === "fatal"
        ? "Canvas renderer: Unavailable"
        : "Canvas renderer: Loading";
  const reportedResetStatus =
    resetStatus.state === "idle"
      ? { ...resetStatus, engineId: engine?.id ?? null }
      : resetStatus;

  return (
    <>
      <output aria-label={rendererLabel} className="sr-only" />
      <div
        aria-label="E2E scenario controls"
        className="fixed bottom-0 right-0 z-[2147483647] flex opacity-[0.01]"
      >
        <input
          ref={viewportInputRef}
          type="text"
          aria-label="E2E viewport precondition"
          className="size-1 shrink-0"
          defaultValue={JSON.stringify(INITIAL_E2E_SCENARIO.viewport)}
        />
        <button
          type="button"
          aria-label="Focus E2E viewport precondition"
          className="size-1 shrink-0 border-0 p-0"
          onClick={() => viewportInputRef.current?.focus()}
        />
        {E2E_SCENARIO_ENTRIES.map((scenario) => (
          <button
            key={scenario.id}
            type="button"
            aria-label={`Prepare E2E scenario: ${scenario.id}`}
            className="size-1 shrink-0 border-0 p-0"
            onClick={() => {
              const viewportInput = viewportInputRef.current;
              if (!viewportInput) {
                throw new Error("E2E viewport precondition is not mounted");
              }
              const viewport =
                parseE2EViewportPrecondition(viewportInput.value);
              viewportInput.value = JSON.stringify(
                INITIAL_E2E_SCENARIO.viewport,
              );
              void resetCoordinator
                .request({
                  scenarioId: scenario.id,
                  viewport,
                })
                .catch(() => {
                  // The typed status value is the single failure transport.
                });
            }}
          />
        ))}
      </div>
      <input
        type="text"
        readOnly
        aria-label="E2E reset status"
        value={JSON.stringify(reportedResetStatus)}
        className="sr-only"
      />
    </>
  );
}

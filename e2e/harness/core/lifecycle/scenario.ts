/**
 * Harness mirror of the product's scenario IDs. Product and E2E packages stay
 * runtime-independent, so the two narrow unions are intentionally maintained
 * at their lifecycle boundary.
 */
export type E2EScenarioId = "empty";

export interface E2EViewportPrecondition {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

export interface PrepareScenarioOptions {
  readonly viewport?: E2EViewportPrecondition;
}

export const DEFAULT_E2E_VIEWPORT: E2EViewportPrecondition = {
  x: 0,
  y: 0,
  scale: 1,
};

export const E2E_WORKSPACE_LAUNCHER_NAME = "Open E2E workspace";

export function prepareScenarioLabel(id: E2EScenarioId): string {
  return `Prepare E2E scenario: ${id}`;
}

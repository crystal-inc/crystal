import type { ViewportState } from "@repo/engine/geometry";
import type { SceneGraphLike } from "@repo/engine/scene";

export const E2E_WORKSPACE = {
  id: "e2e-workspace",
  name: "E2E workspace",
} as const;

export type E2EScenarioId = "empty";

export interface E2EViewportPrecondition {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

export interface E2EScenarioRequest {
  readonly scenarioId: E2EScenarioId;
  readonly viewport: E2EViewportPrecondition;
}

export interface E2EScenarioEntry {
  readonly id: E2EScenarioId;
  readonly viewport: ViewportState;
  readonly build: (graph: SceneGraphLike) => void;
}

function buildEmptyScenario(_graph: SceneGraphLike): void {
  // Scene cleanup is owned by the reset lifecycle. Empty adds no nodes.
}

export const E2E_SCENARIOS: Record<E2EScenarioId, E2EScenarioEntry> = {
  empty: {
    id: "empty",
    viewport: { x: 0, y: 0, scale: 1 },
    build: buildEmptyScenario,
  },
};

export const E2E_SCENARIO_ENTRIES: readonly E2EScenarioEntry[] =
  Object.values(E2E_SCENARIOS);

export const INITIAL_E2E_SCENARIO = E2E_SCENARIOS.empty;

export function parseE2EViewportPrecondition(
  serialized: string,
): E2EViewportPrecondition {
  const parsed: unknown = JSON.parse(serialized);
  if (parsed === null || typeof parsed !== "object") {
    throw new Error("E2E viewport precondition must be an object");
  }
  const candidate = parsed as Readonly<Record<string, unknown>>;
  if (
    typeof candidate.x !== "number" ||
    typeof candidate.y !== "number" ||
    typeof candidate.scale !== "number" ||
    !Number.isFinite(candidate.x) ||
    !Number.isFinite(candidate.y) ||
    !Number.isFinite(candidate.scale) ||
    candidate.scale <= 0
  ) {
    throw new Error(
      "E2E viewport precondition requires finite x/y and a positive finite scale",
    );
  }
  return {
    x: candidate.x,
    y: candidate.y,
    scale: candidate.scale,
  };
}

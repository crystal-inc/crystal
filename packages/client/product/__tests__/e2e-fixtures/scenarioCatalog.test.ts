import { createStandaloneSceneGraph } from "@repo/engine/testing";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  E2E_SCENARIOS,
  E2E_SCENARIO_ENTRIES,
  E2E_WORKSPACE,
  INITIAL_E2E_SCENARIO,
  type E2EScenarioId,
} from "@/features/e2e-fixtures/scenarioCatalog";

describe("scenarioCatalog", () => {
  it("owns one canonical workspace and one initial empty scenario", () => {
    expect(E2E_WORKSPACE).toEqual({
      id: "e2e-workspace",
      name: "E2E workspace",
    });
    expectTypeOf<keyof typeof E2E_SCENARIOS>().toEqualTypeOf<E2EScenarioId>();
    expect(Object.keys(E2E_SCENARIOS)).toEqual(["empty"]);
    expect(E2E_SCENARIO_ENTRIES).toEqual([INITIAL_E2E_SCENARIO]);
    expect(INITIAL_E2E_SCENARIO).toMatchObject({
      id: "empty",
      viewport: { x: 0, y: 0, scale: 1 },
    });
  });

  it("builds the empty scenario deterministically without product nodes", () => {
    for (let build = 0; build < 2; build += 1) {
      const graph = createStandaloneSceneGraph();
      INITIAL_E2E_SCENARIO.build(graph);
      expect([...graph.getAllNodes().values()]).toEqual([]);
    }
  });
});

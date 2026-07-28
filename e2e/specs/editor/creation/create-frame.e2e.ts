import { runShapeCreationScenario } from "./_runShapeCreationScenario.ts";
import {
  SHAPE_AND_CONTAINER_TOOL_CONTRACTS,
  SHAPE_MATRIX_CASE,
} from "./creation.contracts.ts";

describe("editor shape and container click creation", () => {
  it("CMN-CREATE-005 — Frame", async () => {
    await runShapeCreationScenario(SHAPE_AND_CONTAINER_TOOL_CONTRACTS.frame, [
      SHAPE_MATRIX_CASE.lowerClamp,
      SHAPE_MATRIX_CASE.panelsClosed,
    ]);
  });
});

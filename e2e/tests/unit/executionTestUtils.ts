import {
  createExecutionContext,
  createTargetExecutionProfile,
  type ExecutionContext,
} from "../../config/executionProfile.js";
import type { E2ETarget } from "../../harness/core/target.js";

export function testExecution(
  target: Readonly<E2ETarget>,
  runId: string = "unit-run",
): ExecutionContext {
  return createExecutionContext(
    createTargetExecutionProfile(target, {
      deviceName: `Unit ${target.id}`,
      osVersion: "test",
      execution: "local",
    }),
    { GLAZE_E2E_RUN_ID: runId },
  );
}

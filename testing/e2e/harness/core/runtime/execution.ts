import type { ExecutionContext } from '../../../config/executionProfile.ts';

let activeExecution: ExecutionContext | undefined;

export function configureExecution(
  execution: ExecutionContext,
): ExecutionContext {
  activeExecution = execution;
  return execution;
}

export function currentExecution(): ExecutionContext {
  if (activeExecution === undefined) {
    throw new Error(
      'No active E2E execution context. The target WDIO config must configure it before creating the harness.',
    );
  }
  return activeExecution;
}

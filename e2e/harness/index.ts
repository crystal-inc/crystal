import type { ExecutionContext } from '../config/executionProfile.ts';
import { createApp, type AppHarness } from './core/lifecycle/app.ts';
import { currentExecution } from './core/runtime/execution.ts';
import { currentTarget, type E2ETarget } from './core/runtime/target.ts';
import { createInput, type Input } from './core/input/input.ts';
import { createEditor, type EditorHarness } from './editor/editor.ts';

export { createFrontierRenderHarness } from './frontier-render/frontierRender.ts';

export interface Harness {
  readonly app: AppHarness;
  readonly editor: EditorHarness;
  readonly input: Input;
  readonly target: Readonly<E2ETarget>;
  readonly execution: ExecutionContext;
}

export function createHarness(): Harness {
  const target = currentTarget();
  const execution = currentExecution();
  if (execution.profile.targetId !== target.id) {
    throw new Error(
      `E2E execution profile ${JSON.stringify(execution.profile.key)} belongs to ${JSON.stringify(execution.profile.targetId)}, not active target ${JSON.stringify(target.id)}`,
    );
  }
  const input = createInput(target);
  return Object.freeze({
    app: createApp(target, input),
    editor: createEditor(target, input, execution),
    input,
    target,
    execution,
  });
}

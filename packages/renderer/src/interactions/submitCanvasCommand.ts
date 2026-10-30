import type { SharedEngineContext } from '../core/EnginePlugin';
import type { CanvasStateProvider } from '../types';

/** Capture prior interaction work before tracking this independent command. */
export function submitCanvasCommand<T>(
  context: SharedEngineContext,
  state: CanvasStateProvider,
  command: () => T | Promise<T>,
): Promise<T | undefined> {
  const generation = context.interactionTasks.capture();
  const previous = context.interactionTasks.awaitCurrentTasks();
  const run = async () => {
    await previous;
    if (!context.interactionTasks.isCurrent(generation)) return;
    return command();
  };
  return state.submitCommand ? state.submitCommand(run) : run();
}

import { listExperiments, listActiveRuns } from './registry';
import { runExperiment, stopExperiment, stopAll } from './runner';
import { emitCommand } from '@/features/workspace-surface/events/commands';

export interface AiDevHook {
  run(name: string): Promise<string>;
  stop(runIdOrName?: string): boolean | number;
  list(): { experiments: string[]; active: Array<{ runId: string; name: string; startedAt: number }> };
  emit(commandName: string, payload?: unknown): void;
}

export function exposeDevHook(target: Window): void {
  const hook: AiDevHook = {
    run: (name) => runExperiment(name),
    stop: (runIdOrName) => (runIdOrName ? stopExperiment(runIdOrName) : stopAll()),
    list: () => ({
      experiments: listExperiments(),
      active: listActiveRuns().map((r) => ({ runId: r.runId, name: r.name, startedAt: r.startedAt })),
    }),
    emit: (name, payload) => emitCommand(name, payload),
  };
  (target as Window & { __ai?: AiDevHook }).__ai = hook;
  console.info('[ai-bridge] window.__ai dev hook registered. Try: __ai.list()');
}

import {
  getExperiment,
  trackRun,
  untrackRun,
  listActiveRuns,
  findActiveByName,
  type ActiveRun,
} from './registry';

let runCounter = 0;
const genRunId = () => `run-${Date.now()}-${++runCounter}`;

export async function runExperiment(name: string): Promise<string> {
  const loader = getExperiment(name);
  if (!loader) {
    throw new Error(`[ai-bridge] No experiment registered with name: ${name}`);
  }

  const runId = genRunId();
  const controller = new AbortController();

  const promise = (async () => {
    try {
      const mod = await loader();
      await mod.default();
    } catch (e) {
      if (controller.signal.aborted) {
        console.info(`[ai-bridge] experiment "${name}" (${runId}) aborted`);
      } else {
        console.error(`[ai-bridge] experiment "${name}" (${runId}) failed:`, e);
      }
    } finally {
      untrackRun(runId);
    }
  })();

  const run: ActiveRun = { runId, name, controller, promise, startedAt: Date.now() };
  trackRun(run);

  return runId;
}

export function stopExperiment(runIdOrName: string): boolean {
  const all = listActiveRuns();
  const byId = all.find((r) => r.runId === runIdOrName);
  if (byId) {
    byId.controller.abort();
    return true;
  }
  const matches = findActiveByName(runIdOrName);
  for (const m of matches) m.controller.abort();
  return matches.length > 0;
}

export function stopAll(): number {
  const all = listActiveRuns();
  for (const r of all) r.controller.abort();
  return all.length;
}

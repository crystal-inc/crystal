import { appShellStorage } from '@/shared/app-shell/storage/appShellStorage';

/** What this device has seen of real use: active time and finished agent generations. */
export interface UsageMilestones {
  readonly activeMs: number;
  readonly agentGenerations: number;
}

const KEY = 'usage-milestones';
const EMPTY: UsageMilestones = { activeMs: 0, agentGenerations: 0 };
const listeners = new Set<() => void>();

export function readUsageMilestones(): UsageMilestones {
  const stored = appShellStorage.get<Partial<UsageMilestones>>(KEY, EMPTY);
  const count = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) && value > 0
      ? value
      : 0;
  return {
    activeMs: count(stored.activeMs),
    agentGenerations: count(stored.agentGenerations),
  };
}

function update(change: (current: UsageMilestones) => UsageMilestones): void {
  appShellStorage.set(KEY, change(readUsageMilestones()));
  for (const listener of [...listeners]) listener();
}

export function addActiveTime(ms: number): void {
  if (!(ms > 0) || !Number.isFinite(ms)) return;
  update((current) => ({ ...current, activeMs: current.activeMs + ms }));
}

export function noteAgentGeneration(): void {
  update((current) => ({
    ...current,
    agentGenerations: current.agentGenerations + 1,
  }));
}

export function subscribeUsageMilestones(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

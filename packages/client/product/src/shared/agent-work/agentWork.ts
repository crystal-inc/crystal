import { getOptionalClientHost } from '@/platform/clientHostRegistry';

/**
 * How long after its last use of Crystal an agent still counts as working. Between two calls an
 * agent thinks and writes the next one: the longest such pause in 43 recorded design runs (449
 * pauses) was 61 s, 99 % were under 35 s. A longer one costs a slower first call, nothing else.
 */
export const AGENT_WORK_LINGER_MS = 90_000;

let running = 0;
let release: (() => void) | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;

/**
 * An agent is using Crystal, from now until the returned function is called. While one is, and
 * for {@link AGENT_WORK_LINGER_MS} after, the host runs Crystal at full speed even where the
 * user cannot see it; then a hidden Crystal saves energy again.
 */
export function beginAgentWork(): () => void {
  running += 1;
  clearTimeout(idle);
  release ??= getOptionalClientHost()?.holdBackgroundWork?.();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    running -= 1;
    if (running > 0 || !release) return;
    idle = setTimeout(() => {
      release?.();
      release = undefined;
    }, AGENT_WORK_LINGER_MS);
  };
}

/** Whether an agent is using Crystal; with a hold, also between its calls. */
export function isAgentWorking(): boolean {
  return running > 0 || release !== undefined;
}

/** An agent just did something, with no end of its own to wait for. */
export function noteAgentWork(): void {
  beginAgentWork()();
}

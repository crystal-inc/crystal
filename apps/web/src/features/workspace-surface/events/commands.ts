import type { CommandEvent, SubscriptionOptions } from '@repo/workspace/surface';
import { makeStream } from './scene';

// Commands are routed via window-level CustomEvents (ai:<name>) so that
// @repo/ai's devHook.emit() — which also dispatches on window — is picked up
// without a direct dependency between the packages.
export function emitCommand(name: string, payload?: unknown): void {
  window.dispatchEvent(new CustomEvent(`ai:${name}`, { detail: { name, payload } }));
}

export function createCommandEvents() {
  return {
    command(name: string, opts: SubscriptionOptions = {}): AsyncIterable<CommandEvent> {
      return makeStream<CommandEvent>(opts.signal, (push) => {
        const handler = (e: Event) => {
          const detail = (e as CustomEvent).detail;
          push({ kind: 'command', name: detail.name, payload: detail.payload });
        };
        window.addEventListener(`ai:${name}`, handler);
        return () => window.removeEventListener(`ai:${name}`, handler);
      });
    },
  };
}

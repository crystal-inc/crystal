import type { CommandEvent, SubscriptionOptions } from '@repo/workspace/surface';
import { makeStream } from './scene';

const target = new EventTarget();

export function emitCommand(name: string, payload?: unknown): void {
  target.dispatchEvent(new CustomEvent(`ai:${name}`, { detail: { name, payload } }));
}

export function createCommandEvents() {
  return {
    command(name: string, opts: SubscriptionOptions = {}): AsyncIterable<CommandEvent> {
      return makeStream<CommandEvent>(opts.signal, (push) => {
        const handler = (e: Event) => {
          const detail = (e as CustomEvent).detail;
          push({ kind: 'command', name: detail.name, payload: detail.payload });
        };
        target.addEventListener(`ai:${name}`, handler);
        return () => target.removeEventListener(`ai:${name}`, handler);
      });
    },
  };
}

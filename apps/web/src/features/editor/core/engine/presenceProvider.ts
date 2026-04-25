import type { GesturePresence, PresenceProvider } from '@repo/renderer';

class LocalPresenceProvider implements PresenceProvider {
  private localPresence: GesturePresence | null = null;
  private remotePresences: ReadonlyMap<number, GesturePresence> = new Map();
  private listeners = new Set<() => void>();

  getLocalPresence(): GesturePresence | null {
    return this.localPresence;
  }

  setLocalPresence(next: GesturePresence | null): void {
    this.localPresence = next;
    this.notify();
  }

  getRemotePresences(): ReadonlyMap<number, GesturePresence> {
    return this.remotePresences;
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private notify(): void {
    for (const cb of [...this.listeners]) cb();
  }
}

export const presenceProvider: PresenceProvider = new LocalPresenceProvider();

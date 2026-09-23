import type {
  BrowserAuthSession,
  BrowserAuthSnapshot,
} from '@/features/auth/authSession';

type Runtime = Readonly<{ disposeApplication(): Promise<void> }>;
type Auth = Pick<BrowserAuthSession, 'getSnapshot' | 'subscribe'>;
type Lifetime = {
  leases: number;
  generation: number;
  identity: string | null;
  unsubscribe(): void;
};
const lifetimes = new WeakMap<Runtime, Lifetime>();
function identity(snapshot: BrowserAuthSnapshot): string | null {
  return snapshot.status === 'authenticated'
    ? JSON.stringify([snapshot.principal.userId, snapshot.principal.sessionId])
    : null;
}
/** Own private run state at authenticated application lifetime, across React view remounts. */
export function acquireDesignRunApplication(
  runtime: Runtime,
  auth: Auth,
): () => void {
  let lifetime = lifetimes.get(runtime);
  if (!lifetime) {
    lifetime = {
      leases: 0,
      generation: 0,
      identity: identity(auth.getSnapshot()),
      unsubscribe: () => {},
    };
    const owned = lifetime;
    owned.unsubscribe = auth.subscribe(() => {
      const next = identity(auth.getSnapshot());
      if (next === owned.identity) return;
      const hadPrincipal = owned.identity !== null;
      owned.identity = next;
      if (hadPrincipal)
        void runtime.disposeApplication().catch(() => undefined);
    });
    lifetimes.set(runtime, owned);
  }
  const owned = lifetime;
  owned.leases += 1;
  owned.generation += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    owned.leases -= 1;
    const generation = ++owned.generation;
    // React StrictMode reacquires in the same turn; a real unmount does not.
    queueMicrotask(() => {
      if (owned.leases !== 0 || owned.generation !== generation) return;
      owned.unsubscribe();
      lifetimes.delete(runtime);
      void runtime.disposeApplication().catch(() => undefined);
    });
  };
}

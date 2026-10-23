import {
  createHostedCatalogEvents,
  type HostedCatalogEventListener,
  type HostedCatalogSubscribeOptions,
  type OpenHostedCatalogEvents,
} from '@repo/workspace/catalog';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import {
  createHostedCatalogScope,
  type HostedCatalogScope,
} from './hostedCatalogTransport';

type Input = Parameters<typeof createHostedCatalogScope>[0];
type Open = (scope: HostedCatalogScope) => OpenHostedCatalogEvents;
interface Feed {
  readonly endpoint: string;
  readonly userId: string;
  readonly sessionId: string;
  readonly transport: Input['fetch'];
  readonly open: Open;
  readonly scope: HostedCatalogScope;
  readonly source: ReturnType<typeof createHostedCatalogEvents>;
  readonly owners: Set<() => void>;
  dispose(): void;
}

// Live work registry, not retained document data: one feed per exact actor/host/
// transport capture; removed when its last owner ends or its session retires.
const feeds = new WeakMap<BrowserAuthSession, Set<Feed>>();

export function subscribeSharedHostedCatalogEvents(
  input: Input,
  listener: HostedCatalogEventListener,
  open: Open,
  options?: HostedCatalogSubscribeOptions,
): () => void {
  input.signal?.throwIfAborted();
  const identity = input.session.getSnapshot();
  if (identity.status !== 'authenticated')
    throw new Error('Sign in before opening the hosted catalog feed.');
  const endpoint = new URL(input.baseUrl).href;
  let group = feeds.get(input.session);
  if (!group) {
    group = new Set();
    feeds.set(input.session, group);
  }
  const ownedGroup = group;
  let feed = [...ownedGroup].find(
    (entry) =>
      !entry.scope.signal.aborted &&
      entry.endpoint === endpoint &&
      entry.userId === identity.principal.userId &&
      entry.sessionId === identity.principal.sessionId &&
      entry.transport === input.fetch &&
      entry.open === open,
  );
  if (!feed) {
    // The feed has its own actor scope. A document/link owner's abort must not
    // retire it while another catalog/access subscriber still owns it.
    const scope = createHostedCatalogScope({
      baseUrl: endpoint,
      session: input.session,
      fetch: input.fetch,
    });
    let source: ReturnType<typeof createHostedCatalogEvents>;
    try {
      source = createHostedCatalogEvents({
        open: open(scope),
        assertActive: scope.assertActive,
        signal: scope.signal,
      });
    } catch (error) {
      scope.destroy();
      if (!ownedGroup.size && feeds.get(input.session) === ownedGroup)
        feeds.delete(input.session);
      throw error;
    }
    const owners = new Set<() => void>();
    let retired = false;
    const entry: Feed = {
      endpoint,
      userId: scope.userId,
      sessionId: scope.sessionId,
      transport: input.fetch,
      open,
      scope,
      source,
      owners,
      dispose() {
        if (retired) return;
        retired = true;
        for (const release of [...owners]) release();
        source.destroy();
        try {
          scope.destroy();
        } finally {
          ownedGroup.delete(entry);
          if (!ownedGroup.size && feeds.get(input.session) === ownedGroup)
            feeds.delete(input.session);
        }
      },
    };
    scope.signal.addEventListener('abort', entry.dispose, { once: true });
    ownedGroup.add(entry);
    feed = entry;
  }
  const owned = feed;
  let active = true;
  let unsubscribe = () => {};
  const release = () => {
    if (!active) return;
    active = false;
    input.signal?.removeEventListener('abort', release);
    try {
      unsubscribe();
    } finally {
      owned.owners.delete(release);
      if (!owned.owners.size) owned.dispose();
    }
  };
  owned.owners.add(release);
  input.signal?.addEventListener('abort', release, { once: true });
  try {
    unsubscribe = owned.source.subscribe((event) => {
      if (active && !input.signal?.aborted) listener(event);
    }, options);
    // A synchronous connection notification may already have ended this owner.
    if (!active) unsubscribe();
    if (input.signal?.aborted) release();
  } catch (error) {
    release();
    throw error;
  }
  return release;
}

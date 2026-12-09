import type { QueryCache, QueryClient, QueryKey } from '@tanstack/react-query';
import type { ComponentIndexReader } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';

// One query-cache listener dispatches teardown to the exact drawing. Ordinary
// query/observer traffic does not run a callback for every thumbnail.
const queryWatches = new WeakMap<
  QueryCache,
  {
    readonly releases: Map<string, () => void>;
    readonly unsubscribe: () => void;
  }
>();

function untilNextDrawOrRemoval(
  cache: QueryCache,
  hash: string,
  dispose: () => void,
) {
  let group = queryWatches.get(cache);
  if (!group) {
    const releases = new Map<string, () => void>();
    group = {
      releases,
      unsubscribe: cache.subscribe((event) => {
        if (event.type === 'removed') releases.get(event.query.queryHash)?.();
      }),
    };
    queryWatches.set(cache, group);
  }
  const owner = group;
  const release = () => {
    if (owner.releases.get(hash) !== release) return;
    dispose();
    owner.releases.delete(hash);
    if (owner.releases.size === 0) {
      owner.unsubscribe();
      queryWatches.delete(cache);
    }
  };
  owner.releases.set(hash, release);
  return release;
}

/**
 * Observe the sources actually resolved by this drawing, including nested swaps
 * and currently missing sources. The query owns the subscription while its
 * picture is cached, even with no card mounted. Its next draw replaces it.
 */
export function thumbnailComponentSources(
  doc: WorkspaceDoc,
  pageId: string,
  client: QueryClient,
  queryKey: QueryKey,
): ComponentIndexReader {
  const index = doc.componentIndex;
  const cache = client.getQueryCache();
  const hash = client.defaultQueryOptions({ queryKey }).queryHash;
  queryWatches.get(cache)?.releases.get(hash)?.();
  // A raw reference is resolved relative to its page. Keep its former result
  // so adding/removing a duplicate id only redraws if qualification changes.
  const references = new Map<string, Map<string, string | undefined>>();
  const sourcePages = new Set<string>();

  function subscribe() {
    const filters = { queryKey, exact: true };
    const stopIndex = doc.componentRegistry.subscribeComponentIndex(
      (change) => {
        // The card already follows its own page through the list's coalesced
        // graph revision. Only foreign sources need this second signal.
        if (change.pageId === pageId) return;
        let relevant = !change.nodeIds && sourcePages.has(change.pageId);
        for (const nodeId of change.componentSetIds) {
          const lookups = references.get(nodeId);
          if (!lookups) continue;
          for (const [originPageId, previous] of lookups) {
            if (
              previous === change.pageId ||
              previous !==
                index.resolveComponentSet({ pageId: originPageId, nodeId })
                  ?.address.pageId
            ) {
              relevant = true;
              break;
            }
          }
          if (relevant) break;
        }
        if (!relevant) return;
        stop();
        // A first fetch can still be waiting for image bytes without cached
        // data. Cancel it explicitly so its late completion cannot win.
        void client
          .cancelQueries(filters)
          .then(() => client.invalidateQueries(filters));
      },
    );
    const stop = untilNextDrawOrRemoval(cache, hash, stopIndex);
  }

  return {
    resolveComponentSet(reference) {
      if (references.size === 0) subscribe();
      const source = index.resolveComponentSet(reference);
      let lookups = references.get(reference.nodeId);
      if (!lookups) {
        lookups = new Map();
        references.set(reference.nodeId, lookups);
      }
      lookups.set(reference.pageId, source?.address.pageId);
      if (source) sourcePages.add(source.address.pageId);
      return source;
    },
    getComponentSet: (address) => index.getComponentSet(address),
    getVariant: (address) => index.getVariant(address),
    getVariantLayer: (address) => index.getVariantLayer(address),
    alternateVariantLayers: (address) =>
      index.alternateVariantLayers?.(address),
    getInstances: (address) => index.getInstances(address),
  };
}

/**
 * Preview → store synchronization for `TokenStore`. `installPreviewSync`
 * subscribes to the `TokenPreviewStore` and, on each preview change, drops the
 * matching resolution snapshots, refreshes the affected dependency-index entries
 * off the effective (preview-overlaid) tokens, and pushes a non-canonical
 * change notification through the facade's `notifyPreviewChange`. Lifted whole
 * from the facade constructor; facade state routes through `internals`.
 */

import type { TokenId } from './types';
import type { TokenStoreChangeInput } from './storeChanges';
import type { TokenStoreInternals } from './tokenStoreInternals';
import { getToken } from './queries';

export function installPreviewSync(
  internals: TokenStoreInternals,
  notifyPreviewChange: (input: TokenStoreChangeInput) => void,
): () => void {
  return internals.previewStore.subscribe((change) => {
    internals.resolutionCache.invalidatePreviews(change.affectedOwners);
    for (const tokenId of change.affectedTokenIds) {
      refreshDependencyEntries(internals, tokenId);
    }
    const changedPaths = change.affectedTokenIds.flatMap((tokenId) => {
      const token = getToken(internals, tokenId);
      return token?.path === undefined ? [] : [token.path];
    });
    notifyPreviewChange({
      changedPaths,
      previewTokenIds: change.affectedTokenIds,
      previewOwners: change.affectedOwners,
    });
  });
}

function refreshDependencyEntries(
  internals: TokenStoreInternals,
  tokenId: TokenId,
): void {
  for (const location of internals.ownershipIndex.getLocations(tokenId)) {
    const canonical = internals.setStates
      .get(location.setId)
      ?.tokens.get(tokenId);
    if (canonical) {
      internals.dependencyIndex.upsert(
        internals.previewStore.getEffective(canonical),
      );
    }
  }
}

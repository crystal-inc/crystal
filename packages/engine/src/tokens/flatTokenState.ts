/**
 * Decoded shadow of the flat tokens root (`TOKENS_ROOT`): every flat token
 * record by id, plus a per-Set membership index derived from each record's
 * `setId` property.
 *
 * A flat record whose `setId` names no live Set is an ORPHAN. It stays in this
 * shadow (so a Set restored by Undo, or re-created under the same id, finds its
 * members again) but is never part of a Set's materialized tokens, so it is
 * invisible to every read: the same outcome a token written into a concurrently
 * deleted nested Set map had, where Yjs dropped the write.
 *
 * Canonical-state shadow owned by `TokenStore`, rebuilt from the Y.Map at
 * hydration and kept in step by `onFlatTokensChanged`, not a cache.
 */

import type * as Y from 'yjs';
import { deepFreeze } from '@repo/shared';
import type { MaterializedToken, TokenId } from './types';
import { decodeFlatPersistedTokenRecord } from './persistedToken';
import { flatPosition, KeyRanks } from './tokenPositions';

export class FlatTokenState {
  private readonly byId = new Map<TokenId, MaterializedToken>();
  private readonly bySet = new Map<string, Map<TokenId, MaterializedToken>>();
  private readonly ranks = new KeyRanks();

  get(tokenId: TokenId): MaterializedToken | undefined {
    return this.byId.get(tokenId);
  }

  /** Keys of the flat root one transaction touched. */
  noteKeys(keys: Iterable<string | null>): void {
    this.ranks.note(keys);
  }

  /** A flat Token's position in whichever Set holds it. */
  positionOf(tokenId: TokenId): number {
    return flatPosition(this.ranks.get(tokenId)!);
  }

  /** Flat members of one Set; their order is {@link positionOf}, not the map's. */
  membersOf(
    setId: string,
  ): ReadonlyMap<TokenId, MaterializedToken> | undefined {
    return this.bySet.get(setId);
  }

  /** Replace (or, with `undefined`, drop) one record; returns the previous one. */
  put(
    tokenId: TokenId,
    next: MaterializedToken | undefined,
  ): MaterializedToken | undefined {
    const previous = this.byId.get(tokenId);
    if (previous && previous.setId !== next?.setId) {
      const members = this.bySet.get(previous.setId!);
      members?.delete(tokenId);
      if (members?.size === 0) this.bySet.delete(previous.setId!);
    }
    if (!next) {
      this.byId.delete(tokenId);
      return previous;
    }
    this.byId.set(tokenId, next);
    let members = this.bySet.get(next.setId!);
    if (!members) {
      members = new Map();
      this.bySet.set(next.setId!, members);
    }
    members.set(tokenId, next);
    return previous;
  }

  /** Decode one record from the root; `undefined` when the key is absent. */
  static decode(
    yTokens: Y.Map<Y.Map<unknown>>,
    tokenId: TokenId,
  ): MaterializedToken | undefined {
    const yToken = yTokens.get(tokenId);
    if (!yToken) return undefined;
    return deepFreeze(
      decodeFlatPersistedTokenRecord(yToken, { tokenId }),
    ) as MaterializedToken;
  }

  hydrate(yTokens: Y.Map<Y.Map<unknown>>): number {
    this.byId.clear();
    this.bySet.clear();
    this.ranks.reset(yTokens);
    let decoded = 0;
    yTokens.forEach((_yToken, rawTokenId) => {
      const tokenId = rawTokenId as TokenId;
      this.put(tokenId, FlatTokenState.decode(yTokens, tokenId));
      decoded += 1;
    });
    return decoded;
  }
}

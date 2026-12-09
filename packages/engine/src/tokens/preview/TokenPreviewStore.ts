import { deepClone } from '../../utils/clone';
import { deepFreeze } from '@repo/shared';
import type { MaterializedToken, TokenId } from '../types';

export type TokenPreviewOwner = symbol;

export interface TokenPreviewChange {
  readonly revision: number;
  readonly affectedTokenIds: readonly TokenId[];
  readonly affectedOwners: readonly TokenPreviewOwner[];
}

export interface OwnedTokenPreviewStore {
  set(token: MaterializedToken): void;
  remove(tokenId: TokenId): void;
  batch<T>(action: () => T): T;
  clear(): void;
}

interface PreviewEntry {
  readonly sequence: number;
  readonly token: MaterializedToken;
}

function latestEntry(
  previous: PreviewEntry | undefined,
  next: PreviewEntry,
): PreviewEntry {
  return !previous || next.sequence > previous.sequence ? next : previous;
}

type Listener = (change: TokenPreviewChange) => void;

/** Owner-scoped, ID-addressed token substitutions used only by effective reads. */
export class TokenPreviewStore {
  private readonly owners = new Map<
    TokenPreviewOwner,
    Map<TokenId, PreviewEntry>
  >();
  private readonly listeners = new Set<Listener>();
  private sequence = 0;
  private revision = 0;
  private contextRevision = 0;
  private readonly ownerContextRevisions = new Map<TokenPreviewOwner, number>();
  private batchDepth = 0;
  private readonly pendingIds = new Set<TokenId>();
  private readonly pendingOwners = new Set<TokenPreviewOwner>();

  forOwner(owner: TokenPreviewOwner): OwnedTokenPreviewStore {
    return Object.freeze({
      set: (token: MaterializedToken) => this.set(owner, token),
      remove: (tokenId: TokenId) => this.remove(owner, tokenId),
      batch: <T>(action: () => T) => this.batch(action),
      clear: () => this.clear(owner),
    });
  }

  getRevision(): number {
    return this.revision;
  }

  getOwnerContextRevision(owner: TokenPreviewOwner): number {
    return this.ownerContextRevisions.get(owner) ?? 0;
  }

  getContextRevision(excludingOwner?: TokenPreviewOwner): number {
    return (
      this.contextRevision -
      (excludingOwner === undefined
        ? 0
        : (this.ownerContextRevisions.get(excludingOwner) ?? 0))
    );
  }

  /** Stable cache key for the effective preview layer visible to one reader. */
  getContextKey(excludingOwner?: TokenPreviewOwner): string {
    if (excludingOwner === undefined) return String(this.revision);
    const sequences: number[] = [];
    for (const [owner, entries] of this.owners) {
      if (owner === excludingOwner) continue;
      for (const entry of entries.values()) sequences.push(entry.sequence);
    }
    return sequences.sort((left, right) => left - right).join(',');
  }

  hasPreviews(): boolean {
    return this.owners.size > 0;
  }

  /** Effective, immutable substitutions at this instant, independent of owner lifetimes. */
  captureEffectiveTokens(): readonly MaterializedToken[] {
    const effective = new Map<TokenId, PreviewEntry>();
    for (const entries of this.owners.values()) {
      for (const [id, entry] of entries) {
        effective.set(id, latestEntry(effective.get(id), entry));
      }
    }
    return Array.from(effective.values(), (entry) => entry.token);
  }

  /** Canonical data plus exactly this owner's substitutions. */
  getForOwner(
    canonical: MaterializedToken,
    owner: TokenPreviewOwner,
  ): MaterializedToken {
    return this.owners.get(owner)?.get(canonical.id)?.token ?? canonical;
  }

  getEffective(
    canonical: MaterializedToken,
    excludingOwner?: TokenPreviewOwner,
  ): MaterializedToken {
    let winner: PreviewEntry | undefined;
    for (const [owner, entries] of this.owners) {
      if (owner === excludingOwner) continue;
      const candidate = entries.get(canonical.id);
      if (candidate) winner = latestEntry(winner, candidate);
    }
    return winner?.token ?? canonical;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(owner: TokenPreviewOwner, token: MaterializedToken): void {
    let entries = this.owners.get(owner);
    if (!entries) {
      entries = new Map();
      this.owners.set(owner, entries);
    }
    const owned = deepFreeze(deepClone(token)) as MaterializedToken;
    entries.set(token.id, { sequence: ++this.sequence, token: owned });
    this.changed(owner, token.id);
  }

  private remove(owner: TokenPreviewOwner, tokenId: TokenId): void {
    const entries = this.owners.get(owner);
    if (!entries?.delete(tokenId)) return;
    if (entries.size === 0) this.owners.delete(owner);
    this.changed(owner, tokenId);
  }

  private clear(owner: TokenPreviewOwner): void {
    const entries = this.owners.get(owner);
    if (!entries) return;
    this.owners.delete(owner);
    this.batch(() => {
      for (const tokenId of entries.keys()) this.changed(owner, tokenId);
    });
  }

  private batch<T>(action: () => T): T {
    this.batchDepth += 1;
    try {
      return action();
    } finally {
      this.batchDepth -= 1;
      if (this.batchDepth === 0) this.flush();
    }
  }

  private changed(owner: TokenPreviewOwner, tokenId: TokenId): void {
    this.pendingIds.add(tokenId);
    this.pendingOwners.add(owner);
    if (this.batchDepth === 0) this.flush();
  }

  private flush(): void {
    if (this.pendingIds.size === 0) return;
    const affectedOwners = Object.freeze([...this.pendingOwners]);
    this.contextRevision += affectedOwners.length;
    for (const owner of affectedOwners) {
      this.ownerContextRevisions.set(
        owner,
        (this.ownerContextRevisions.get(owner) ?? 0) + 1,
      );
    }
    const change = Object.freeze({
      revision: ++this.revision,
      affectedTokenIds: Object.freeze([...this.pendingIds]),
      affectedOwners,
    });
    this.pendingIds.clear();
    this.pendingOwners.clear();
    for (const listener of [...this.listeners]) listener(change);
    for (const owner of affectedOwners) {
      if (!this.owners.has(owner)) this.ownerContextRevisions.delete(owner);
    }
  }
}

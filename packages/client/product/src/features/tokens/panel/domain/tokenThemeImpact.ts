import {
  collectReferencedPaths,
  type TokenId,
  type TokenResolutionSnapshot,
} from '@repo/engine/tokens';

/** A winning value affects enabled tokens directly or through reference chains. */
export function tokenAffectsSnapshot(
  tokenId: TokenId,
  snapshot: Pick<TokenResolutionSnapshot, 'flatContext' | 'enabledPaths'>,
): boolean {
  const target = [...snapshot.flatContext].find(
    ([, token]) => token.id === tokenId,
  );
  if (!target) return false;
  const targetPath = target[0];
  if (snapshot.enabledPaths.has(targetPath)) return true;
  const consumers = new Map<string, string[]>();
  for (const [path, token] of snapshot.flatContext) {
    for (const reference of collectReferencedPaths(token.value)) {
      const paths = consumers.get(reference) ?? [];
      paths.push(path);
      consumers.set(reference, paths);
    }
  }
  const pending = [targetPath];
  const visited = new Set(pending);
  while (pending.length > 0) {
    const path = pending.pop()!;
    for (const consumer of consumers.get(path) ?? []) {
      if (snapshot.enabledPaths.has(consumer)) return true;
      if (!visited.has(consumer)) {
        visited.add(consumer);
        pending.push(consumer);
      }
    }
  }
  return false;
}

import { sha256 } from '@repo/shared';

/** Order-independent identity check outside the routed pointer work. */
export function selectionIdentityDigest(keys: readonly string[]): string {
  return sha256(new TextEncoder().encode(JSON.stringify([...keys].sort())));
}

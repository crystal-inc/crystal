import type { Mention } from '../comment.types'

/**
 * Parses a comment body for @mention tokens and resolves them to known actors. The concrete adapter
 * reaches the auth/user directory ONLY through a DI-injected port — never a cross-feature source
 * import — so this seam is the single place comments meets identity. Returns the resolved
 * {@link Mention}s; downstream notification fan-out (email/in-app) is a separate concern.
 *
 * SKELETON: interface only.
 */
export interface MentionResolverPort {
  /** Find @mention tokens in `body` and resolve each to a known actor (unknown handles are dropped). */
  resolve(body: string): Promise<readonly Mention[]>
}

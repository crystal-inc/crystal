import type { Mention } from '../../domain/comment.types'
import type { MentionResolverPort } from '../../domain/ports/mention-resolver.port'

/**
 * The default `MentionResolverPort`. The real impl parses @handle tokens from a comment body and
 * resolves them against the user directory via a DI-injected auth/user port — never a cross-feature
 * source import. This adapter is the only place comments meets identity, satisfying the "no feature
 * imports another feature's internals" rule.
 *
 * The injected directory dependency is deliberately left untyped in the skeleton (no cross-feature
 * import) — it is added when auth exposes its user-lookup port.
 *
 * SKELETON: throws `not implemented`.
 */
export function createDirectoryMentionResolverAdapter(): MentionResolverPort {
  return {
    resolve(_body: string): Promise<readonly Mention[]> {
      throw new Error('mentionResolver.resolve: not implemented')
    },
  }
}

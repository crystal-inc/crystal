import { asFunction, type AwilixContainer } from 'awilix'
import type { Logger } from 'pino'
import { createDirectoryMentionResolverAdapter } from './adapters/outbound/directory-mention-resolver.adapter'
import { createPostgresCommentRepositoryAdapter } from './adapters/outbound/postgres-comment-repository.adapter'
import { createPostgresThreadRepositoryAdapter } from './adapters/outbound/postgres-thread-repository.adapter'
import { createListThreadsUseCase } from './application/list-threads.usecase'
import { createMutateCommentUseCase } from './application/mutate-comment.usecase'
import { createPostCommentUseCase } from './application/post-comment.usecase'
import { createReplyToThreadUseCase } from './application/reply-to-thread.usecase'
import { createSetThreadStatusUseCase } from './application/set-thread-status.usecase'

/**
 * Wire the comments feature's ports → adapters into the root container.
 *
 * SKELETON + UNWIRED: complete + ready, but intentionally NOT called from `main/compose.ts`, and the
 * router is NOT mounted by the transport. Every adapter/use-case throws `not implemented`, so the
 * running server is unaffected until comments is implemented.
 *
 * Lifetimes: the thread + comment repositories hold a per-PROCESS DB pool, so they are SINGLETON; the
 * mention resolver is stateless (it calls a DI-injected user-directory port), also SINGLETON.
 * Use-cases are SCOPED (built per request, scoped logger).
 */
export function registerCommentsModule(container: AwilixContainer): void {
  container.register({
    // outbound adapters — process-lived resources → SINGLETON
    threadRepository: asFunction(({ logger }: { logger: Logger }) =>
      createPostgresThreadRepositoryAdapter({ logger }),
    ).singleton(),
    commentRepository: asFunction(({ logger }: { logger: Logger }) =>
      createPostgresCommentRepositoryAdapter({ logger }),
    ).singleton(),
    mentionResolver: asFunction(() => createDirectoryMentionResolverAdapter()).singleton(),

    // use-cases (close over the ports above) → SCOPED
    postCommentUseCase: asFunction(({ threadRepository, commentRepository, mentionResolver }) =>
      createPostCommentUseCase({
        threads: threadRepository,
        comments: commentRepository,
        mentions: mentionResolver,
      }),
    ).scoped(),
    replyToThreadUseCase: asFunction(({ threadRepository, commentRepository, mentionResolver }) =>
      createReplyToThreadUseCase({
        threads: threadRepository,
        comments: commentRepository,
        mentions: mentionResolver,
      }),
    ).scoped(),
    setThreadStatusUseCase: asFunction(({ threadRepository }) =>
      createSetThreadStatusUseCase({ threads: threadRepository }),
    ).scoped(),
    mutateCommentUseCase: asFunction(({ commentRepository, threadRepository, mentionResolver }) =>
      createMutateCommentUseCase({
        comments: commentRepository,
        threads: threadRepository,
        mentions: mentionResolver,
      }),
    ).scoped(),
    listThreadsUseCase: asFunction(({ threadRepository }) =>
      createListThreadsUseCase({ threads: threadRepository }),
    ).scoped(),
  })
}

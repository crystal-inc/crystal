import type { AwilixContainer } from 'awilix'
import { ORPCError, os } from '@orpc/server'
import { AppError } from '../../../../shared/errors/base-error'
import type { ListThreadsUseCase } from '../../application/list-threads.usecase'
import type { MutateCommentUseCase } from '../../application/mutate-comment.usecase'
import type { PostCommentUseCase } from '../../application/post-comment.usecase'
import type { ReplyToThreadUseCase } from '../../application/reply-to-thread.usecase'
import type { SetThreadStatusUseCase } from '../../application/set-thread-status.usecase'

/**
 * The oRPC context for the comments router: the per-request Awilix scope. The verified `Principal`
 * (attached upstream by the auth principal hook) becomes the comment `authorId` + the author-gate for
 * edit/delete once auth is wired.
 */
export interface CommentsRouterContext {
  scope: AwilixContainer
}

const base = os.$context<CommentsRouterContext>()

/**
 * Contract-first router for comments, mirroring `capture.http.ts`'s error-mapping shape: resolve the
 * use-case from the request scope, map any thrown domain `AppError` onto an `ORPCError` with the same
 * stable `code` + HTTP status.
 *
 * SKELETON: handlers resolve inert use-cases, and a proper oRPC CONTRACT (zod schemas in
 * `@repo/api-contracts`) is intentionally not authored yet. NOT mounted by the transport.
 */
export function buildCommentsRouter() {
  return base.router({
    post: base.handler(async ({ context }) => {
      const post = context.scope.resolve<PostCommentUseCase>('postCommentUseCase')
      return withErrorMapping(() =>
        post({
          authorId: '' as never,
          anchor: { kind: 'point', documentId: '' as never, point: { pageId: '' as never, x: 0, y: 0 } },
          body: '',
        }),
      )
    }),
    reply: base.handler(async ({ context }) => {
      const reply = context.scope.resolve<ReplyToThreadUseCase>('replyToThreadUseCase')
      return withErrorMapping(() => reply({ threadId: '' as never, authorId: '' as never, body: '' }))
    }),
    resolve: base.handler(async ({ context }) => {
      const setStatus = context.scope.resolve<SetThreadStatusUseCase>('setThreadStatusUseCase')
      return withErrorMapping(() => setStatus.resolve('' as never, '' as never))
    }),
    reopen: base.handler(async ({ context }) => {
      const setStatus = context.scope.resolve<SetThreadStatusUseCase>('setThreadStatusUseCase')
      return withErrorMapping(() => setStatus.reopen('' as never, '' as never))
    }),
    edit: base.handler(async ({ context }) => {
      const mutate = context.scope.resolve<MutateCommentUseCase>('mutateCommentUseCase')
      return withErrorMapping(() => mutate.edit({ commentId: '' as never, by: '' as never, body: '' }))
    }),
    delete: base.handler(async ({ context }) => {
      const mutate = context.scope.resolve<MutateCommentUseCase>('mutateCommentUseCase')
      return withErrorMapping(async () => {
        await mutate.remove('' as never, '' as never)
        return { ok: true as const }
      })
    }),
    listThreads: base.handler(async ({ context }) => {
      const listThreads = context.scope.resolve<ListThreadsUseCase>('listThreadsUseCase')
      return withErrorMapping(() => listThreads('' as never))
    }),
  })
}

/** Map a thrown domain `AppError` onto an `ORPCError` with the same stable code + status. */
async function withErrorMapping<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof AppError) {
      throw new ORPCError(err.code, { status: err.httpStatus, message: err.message })
    }
    throw err
  }
}

export type CommentsRouter = ReturnType<typeof buildCommentsRouter>

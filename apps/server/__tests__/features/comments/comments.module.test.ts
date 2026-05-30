import { asValue, createContainer } from 'awilix'
import { describe, expect, it } from 'vitest'
import { createLogger } from '@/shared/observability/logger'
import { parseConfig } from '@/shared/config/env'
import { registerCommentsModule } from '@/features/comments/comments.module'
import type { PostCommentUseCase } from '@/features/comments/application/post-comment.usecase'

const TEST_ENV = {
  NODE_ENV: 'test',
  BROWSERBASE_API_KEY: 'k',
  BROWSERBASE_PROJECT_ID: 'p',
}

/**
 * The comments module is a SKELETON: registration wires the keys, but every resolved adapter/use-case
 * method throws `not implemented`. These tests assert the wiring is resolvable + inert.
 */
describe('comments module (skeleton)', () => {
  function compose() {
    const config = parseConfig(TEST_ENV)
    const container = createContainer()
    container.register({
      config: asValue(config),
      logger: asValue(createLogger(config.logLevel)),
    })
    registerCommentsModule(container)
    return container.createScope()
  }

  it('registers all use-case + adapter keys (resolvable)', () => {
    const scope = compose()
    for (const key of [
      'threadRepository',
      'commentRepository',
      'mentionResolver',
      'postCommentUseCase',
      'replyToThreadUseCase',
      'setThreadStatusUseCase',
      'mutateCommentUseCase',
      'listThreadsUseCase',
    ]) {
      expect(() => scope.resolve(key)).not.toThrow()
    }
  })

  it('resolved use-cases are inert stubs (throw not implemented)', () => {
    const scope = compose()
    const post = scope.resolve<PostCommentUseCase>('postCommentUseCase')
    expect(() =>
      post({
        authorId: 'a' as never,
        anchor: {
          kind: 'point',
          documentId: 'd' as never,
          point: { pageId: 'pg' as never, x: 0, y: 0 },
        },
        body: 'hi',
      }),
    ).toThrow('postComment: not implemented')
  })
})

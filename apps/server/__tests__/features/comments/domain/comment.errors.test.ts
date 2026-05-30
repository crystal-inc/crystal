import { describe, expect, it } from 'vitest'
import { AppError } from '@/shared/errors/base-error'
import {
  CommentEditForbiddenError,
  CommentNotFoundError,
  ThreadResolvedError,
} from '@/features/comments/domain/comment.errors'

describe('comments domain errors', () => {
  it('CommentNotFoundError → COMMENT_NOT_FOUND / 404', () => {
    const err = new CommentNotFoundError('missing')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('COMMENT_NOT_FOUND')
    expect(err.httpStatus).toBe(404)
  })

  it('ThreadResolvedError → THREAD_RESOLVED / 409', () => {
    const err = new ThreadResolvedError('already resolved')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('THREAD_RESOLVED')
    expect(err.httpStatus).toBe(409)
  })

  it('CommentEditForbiddenError → COMMENT_EDIT_FORBIDDEN / 403', () => {
    const err = new CommentEditForbiddenError('not author')
    expect(err.code).toBe('COMMENT_EDIT_FORBIDDEN')
    expect(err.httpStatus).toBe(403)
  })
})

import { expectTypeOf } from 'vitest'
import type {
  Comment,
  CommentAnchor,
  CommentId,
  Mention,
  Thread,
  ThreadId,
  ThreadStatus,
} from '@/features/comments/domain/comment.types'

// Branded ids reject raw strings.
expectTypeOf<string>().not.toMatchTypeOf<ThreadId>()
expectTypeOf<string>().not.toMatchTypeOf<CommentId>()
expectTypeOf<ThreadId>().toMatchTypeOf<string>()

// CommentAnchor is a discriminated union on `kind` covering node / region / point.
expectTypeOf<CommentAnchor>().toHaveProperty('kind')
expectTypeOf<Extract<CommentAnchor, { kind: 'node' }>>().toHaveProperty('nodeId')
expectTypeOf<Extract<CommentAnchor, { kind: 'region' }>>().toHaveProperty('width').toEqualTypeOf<number>()
expectTypeOf<Extract<CommentAnchor, { kind: 'point' }>>().toHaveProperty('point')

// A thread carries its anchor + a status + the resolve stamp.
expectTypeOf<Thread>().toHaveProperty('anchor').toEqualTypeOf<CommentAnchor>()
expectTypeOf<Thread>().toHaveProperty('status').toEqualTypeOf<ThreadStatus>()
expectTypeOf<ThreadStatus>().toEqualTypeOf<'open' | 'resolved'>()
expectTypeOf<Thread>().toHaveProperty('resolvedBy')

// A comment belongs to a thread + carries resolved mentions.
expectTypeOf<Comment>().toHaveProperty('threadId').toEqualTypeOf<ThreadId>()
expectTypeOf<Comment>().toHaveProperty('mentions').toEqualTypeOf<readonly Mention[]>()
expectTypeOf<Comment>().toHaveProperty('editedAt').toEqualTypeOf<number | null>()

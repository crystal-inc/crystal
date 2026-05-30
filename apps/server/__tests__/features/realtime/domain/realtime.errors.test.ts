import { describe, expect, it } from 'vitest'
import { AppError } from '@/shared/errors/base-error'
import {
  ConnectionRejectedError,
  InvalidSyncMessageError,
  RoomCapacityExceededError,
  RoomNotFoundError,
} from '@/features/realtime/domain/realtime.errors'

describe('realtime domain errors', () => {
  it('RoomNotFoundError → ROOM_NOT_FOUND / 404', () => {
    const err = new RoomNotFoundError('room gone')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('ROOM_NOT_FOUND')
    expect(err.httpStatus).toBe(404)
  })

  it('ConnectionRejectedError → CONNECTION_REJECTED / 403', () => {
    const err = new ConnectionRejectedError('forbidden')
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe('CONNECTION_REJECTED')
    expect(err.httpStatus).toBe(403)
  })

  it('InvalidSyncMessageError → INVALID_SYNC_MESSAGE / 400', () => {
    const err = new InvalidSyncMessageError('malformed')
    expect(err.code).toBe('INVALID_SYNC_MESSAGE')
    expect(err.httpStatus).toBe(400)
  })

  it('RoomCapacityExceededError → ROOM_CAPACITY_EXCEEDED / 503', () => {
    const err = new RoomCapacityExceededError('full')
    expect(err.code).toBe('ROOM_CAPACITY_EXCEEDED')
    expect(err.httpStatus).toBe(503)
  })
})

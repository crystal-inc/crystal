import { AppError } from '../../../shared/errors/base-error'

/**
 * Realtime-feature domain errors. Each extends the cross-cutting `AppError` base and carries a
 * stable `code` + the HTTP status the transport maps it to (a WS upgrade rejection reuses the same
 * status for the pre-upgrade HTTP response).
 *
 * SKELETON: declarations only.
 */

/** The requested room does not exist (and could not be lazily created). */
export class RoomNotFoundError extends AppError {
  readonly code = 'ROOM_NOT_FOUND'
  readonly httpStatus = 404
}

/** The connection was authenticated but is not permitted to join the room. */
export class ConnectionRejectedError extends AppError {
  readonly code = 'CONNECTION_REJECTED'
  readonly httpStatus = 403
}

/** An inbound update/presence message was malformed or violated a coarse document-level check. */
export class InvalidSyncMessageError extends AppError {
  readonly code = 'INVALID_SYNC_MESSAGE'
  readonly httpStatus = 400
}

/** The room is at its connection cap. */
export class RoomCapacityExceededError extends AppError {
  readonly code = 'ROOM_CAPACITY_EXCEEDED'
  readonly httpStatus = 503
}

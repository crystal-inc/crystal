import type { PubSubMessage, PubSubPort } from '../../domain/ports/pubsub.port'
import type { RoomId } from '../../domain/realtime.types'

export interface RedisPubSubDeps {
  /** This node's stable id — stamped on published messages so subscribers can skip their own echo. */
  nodeId: string
}

/**
 * Redis pub/sub `PubSubPort` for cross-node room fan-out. Placeholder for the real Redis client
 * wiring (no `redis`/`ioredis` dependency added yet). A single-node deployment swaps this for a
 * no-op adapter behind the same port.
 *
 * SKELETON: throws `not implemented`.
 */
export function createRedisPubSubAdapter(_deps: RedisPubSubDeps): PubSubPort {
  return {
    publish(_roomId: RoomId, _message: PubSubMessage): Promise<void> {
      throw new Error('pubsub.publish: not implemented')
    },
    subscribe(
      _roomId: RoomId,
      _handler: (message: PubSubMessage) => void,
    ): Promise<() => void> {
      throw new Error('pubsub.subscribe: not implemented')
    },
  }
}

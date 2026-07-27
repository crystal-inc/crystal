import type { ClockPort } from '../../domain/ports/clock.port'

export function createSystemClockAdapter(): ClockPort {
  return Object.freeze({
    nowIso: () => new Date().toISOString(),
  })
}

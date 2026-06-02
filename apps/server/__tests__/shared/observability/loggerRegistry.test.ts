import { describe, it, expect } from 'vitest'
import pino from 'pino'
import { createLoggerRegistry } from '@/shared/observability/loggerRegistry'

describe('createLoggerRegistry', () => {
  it('levelFor returns the per-module override, else the root level', () => {
    const reg = createLoggerRegistry(pino({ level: 'info' }), { capture: 'debug' })
    expect(reg.levelFor('capture')).toBe('debug')
    expect(reg.levelFor('auth')).toBe('info')
  })

  it('forModule caches the child and pins it to the module level', () => {
    const reg = createLoggerRegistry(pino({ level: 'info' }), { capture: 'debug' })
    const a = reg.forModule('capture')
    const b = reg.forModule('capture')
    expect(a).toBe(b)
    expect(a.level).toBe('debug')
    expect(reg.forModule('auth').level).toBe('info')
  })

  it('child(parent, module) tags `module` at the module level, inheriting the parent bindings', () => {
    const root = pino({ level: 'info' })
    const reg = createLoggerRegistry(root, { capture: 'trace' })
    const requestLogger = root.child({ reqId: 'r1' })
    const log = reg.child(requestLogger, 'capture')
    expect(log.level).toBe('trace')
    expect(log.bindings()).toMatchObject({ reqId: 'r1', module: 'capture' })
  })

  it('setLevel(level, module) updates the override AND the live cached child', () => {
    const reg = createLoggerRegistry(pino({ level: 'info' }))
    const child = reg.forModule('capture')
    expect(child.level).toBe('info')
    reg.setLevel('warn', 'capture')
    expect(reg.levelFor('capture')).toBe('warn')
    expect(child.level).toBe('warn')
    expect(reg.levels()).toEqual({ capture: 'warn' })
  })

  it('setLevel(level) with no module sets the ROOT level and moves only non-overridden children', () => {
    const root = pino({ level: 'info' })
    const reg = createLoggerRegistry(root, { capture: 'debug' })
    const tracksRoot = reg.forModule('auth')
    const overridden = reg.forModule('capture')
    reg.setLevel('error')
    expect(root.level).toBe('error')
    expect(tracksRoot.level).toBe('error')
    expect(overridden.level).toBe('debug')
  })
})

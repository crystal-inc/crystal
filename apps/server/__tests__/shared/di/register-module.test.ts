import { asValue, createContainer, type AwilixContainer } from 'awilix'
import { describe, expect, it } from 'vitest'
import type { ModuleRegistration } from '../../../src/shared/di/register-module'

describe('ModuleRegistration', () => {
  it('a module registers resolvable dependencies into the container', () => {
    const mod: ModuleRegistration = (c) => c.register({ answer: asValue(42) })
    const container: AwilixContainer = createContainer()
    mod(container)
    expect(container.resolve<number>('answer')).toBe(42)
  })
})

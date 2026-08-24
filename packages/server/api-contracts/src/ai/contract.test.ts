import { describe, expect, it } from 'vitest'
import { AgentModelSummarySchema } from './contract'

describe('public agent model summary', () => {
  it('contains only the stable id and display name needed by the selector', () => {
    expect(AgentModelSummarySchema.parse({
      id: 'claude-sonnet',
      displayName: 'Claude Sonnet',
    })).toEqual({
      id: 'claude-sonnet',
      displayName: 'Claude Sonnet',
    })

    expect(AgentModelSummarySchema.safeParse({
      id: 'claude-sonnet',
      displayName: 'Claude Sonnet',
      provider: 'claude-code',
    }).success).toBe(false)
  })
})

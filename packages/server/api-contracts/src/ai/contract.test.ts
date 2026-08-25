import { describe, expect, it } from 'vitest'
import {
  AgentModelDiscoverySchema,
  AgentModelSummarySchema,
  AgentRunEventSchema,
  OpenAgentRunInputSchema,
  StopAgentNodeInputSchema,
} from './contract'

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

  it('reports provider-neutral fixed guidance without accepting raw provider details', () => {
    const discovery = {
      models: [],
      diagnostics: [{
        code: 'agent.executable-missing',
        message: 'Install a supported agent provider CLI, then reopen Crystal.',
      }],
    }

    expect(AgentModelDiscoverySchema.parse(discovery)).toEqual(discovery)
    expect(AgentModelDiscoverySchema.safeParse({
      ...discovery,
      diagnostics: [{
        ...discovery.diagnostics[0],
        executablePath: '/Users/private/bin/provider-secret',
      }],
    }).success).toBe(false)
  })
})

describe('public live agent run stream', () => {
  it('carries the complete provider-neutral root and child lifecycle', () => {
    const events = [
      { kind: 'run.opened', runId: 'run-1', rootNodeId: 'node-root' },
      {
        kind: 'agent.discovered',
        runId: 'run-1',
        node: {
          id: 'node-root',
          parentId: null,
          label: 'Main agent',
          status: 'running',
          capabilities: { directInput: true, targetedStop: false },
        },
      },
      {
        kind: 'agent.discovered',
        runId: 'run-1',
        node: {
          id: 'node-child',
          parentId: 'node-root',
          label: 'Researcher',
          status: 'pending',
          capabilities: { directInput: false, targetedStop: false },
        },
      },
      {
        kind: 'node.status.changed',
        runId: 'run-1',
        nodeId: 'node-child',
        status: 'running',
      },
      {
        kind: 'transcript.upserted',
        runId: 'run-1',
        nodeId: 'node-root',
        turnId: 'turn-root',
        phase: 'final',
        item: {
          kind: 'delegation',
          id: 'item-delegation',
          childNodeIds: ['node-child'],
          label: 'Delegated to Researcher',
          status: 'completed',
        },
      },
      {
        kind: 'turn.terminal',
        runId: 'run-1',
        nodeId: 'node-child',
        turnId: 'turn-child',
        outcome: 'completed',
      },
      {
        kind: 'run.terminal',
        runId: 'run-1',
        outcome: 'completed',
      },
      {
        kind: 'diagnostic',
        runId: 'run-1',
        level: 'warning',
        code: 'CHILD_OUTPUT_DELAYED',
        message: 'A child event arrived late',
      },
    ] as const

    expect(events.map((event) => AgentRunEventSchema.parse(event))).toEqual(events)
    expect(OpenAgentRunInputSchema.parse({
      model: 'claude-sonnet',
      prompt: 'Inspect the toolbar',
    })).toEqual({
      model: 'claude-sonnet',
      prompt: 'Inspect the toolbar',
    })
    expect(OpenAgentRunInputSchema.safeParse({
      model: 'claude-sonnet',
      prompt: 'Inspect the toolbar',
      workingDirectory: '/client-controlled-path',
    }).success).toBe(false)
    expect(StopAgentNodeInputSchema.parse({
      runId: 'run-1',
      nodeId: 'node-child',
    })).toEqual({ runId: 'run-1', nodeId: 'node-child' })
  })

  it('does not expose provider identities or records', () => {
    expect(AgentRunEventSchema.safeParse({
      kind: 'agent.discovered',
      runId: 'run-1',
      node: {
        id: 'node-child',
        parentId: 'node-root',
        label: 'Researcher',
        status: 'running',
        capabilities: { directInput: false, targetedStop: false },
        providerThreadId: 'thread-provider-private',
      },
    }).success).toBe(false)

    expect(AgentRunEventSchema.safeParse({
      kind: 'diagnostic',
      runId: 'run-1',
      level: 'warning',
      code: 'SAFE_CODE',
      message: 'Safe summary',
      rawProviderRecord: { token: 'secret' },
    }).success).toBe(false)
  })
})

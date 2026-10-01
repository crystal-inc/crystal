import { describe, expect, it } from 'vitest'
import {
  AgentModelSummarySchema,
  AgentModelDiscoverySchema,
  AgentNodeSchema,
  AgentTranscriptItemSchema,
  ConversationTurnEventSchema,
  CompleteConversationTurnInputSchema,
  CompleteConversationTurnResultSchema,
  DeleteConversationSessionInputSchema,
  DeleteConversationSessionResultSchema,
  SendConversationMessageInputSchema,
  SendConversationMessageResultSchema,
} from './contract'

describe('provider-neutral conversation input contract', () => {
  it('contains only Crystal identities and the user message', () => {
    expect(SendConversationMessageInputSchema.parse({
      runId: 'run-1',
      nodeId: 'root-1',
      clientMessageId: 'message-2',
      text: 'First fix the tests',
    })).toEqual({
      runId: 'run-1',
      nodeId: 'root-1',
      clientMessageId: 'message-2',
      text: 'First fix the tests',
    })
    expect(SendConversationMessageInputSchema.safeParse({
      runId: 'run-1',
      nodeId: 'root-1',
      clientMessageId: 'message-2',
      text: 'First fix the tests',
      providerTurnId: 'provider-private',
    }).success).toBe(false)
    expect(SendConversationMessageResultSchema.parse({
      kind: 'accepted',
    })).toEqual({ kind: 'accepted' })
    expect(SendConversationMessageResultSchema.parse({
      kind: 'not-active',
    })).toEqual({ kind: 'not-active' })
  })
})
describe('public agent model summary', () => {
  it('requires explicit execution location and availability', () => {
    expect(AgentModelSummarySchema.safeParse({
      id: 'device:codex:model', displayName: 'Codex',
      executionLocation: 'device', availability: 'available',
    }).success).toBe(true)
    expect(AgentModelSummarySchema.safeParse({
      id: 'ambiguous', displayName: 'Unknown',
    }).success).toBe(false)
  })

  it('contains the explicit offering identity needed by the selector', () => {
    expect(AgentModelSummarySchema.parse({
      id: 'claude-sonnet',
      displayName: 'Claude Sonnet',
      executionLocation: 'device',
      availability: 'available',
    })).toEqual({
      id: 'claude-sonnet',
      displayName: 'Claude Sonnet',
      executionLocation: 'device',
      availability: 'available',
    })

    expect(AgentModelSummarySchema.safeParse({
      id: 'claude-sonnet',
      displayName: 'Claude Sonnet',
      executionLocation: 'device',
      availability: 'available',
      provider: 'claude-code',
    }).success).toBe(false)
  })

  it('keeps availability diagnostics provider-neutral and actionable', () => {
    expect(AgentModelDiscoverySchema.parse({
      models: [],
      diagnostics: [{
        code: 'agent.unsupported-version',
        message: 'Update the provider CLI to the supported version.',
      }],
    })).toEqual({
      models: [],
      diagnostics: [{
        code: 'agent.unsupported-version',
        message: 'Update the provider CLI to the supported version.',
      }],
    })
  })
})

describe('provider-neutral conversation turn contract', () => {
  it('accepts only the explicit canvas work kind on an agent node', () => {
    expect(AgentNodeSchema.parse({
      id: 'canvas-child-1',
      parentId: 'root-1',
      label: '/root/canvas_worker',
      status: 'running',
      workKind: 'canvas',
      capabilities: { directInput: false, targetedStop: true },
    })).toMatchObject({ workKind: 'canvas' })
    expect(AgentNodeSchema.safeParse({
      id: 'ordinary-child-1',
      parentId: 'root-1',
      label: 'Researcher',
      status: 'running',
      workKind: 'research',
      capabilities: { directInput: false, targetedStop: true },
    }).success).toBe(false)
    expect(AgentNodeSchema.safeParse({
      id: 'ordinary-child-2',
      parentId: 'root-1',
      label: 'Researcher',
      status: 'running',
      capabilities: { directInput: false, targetedStop: true },
    }).success).toBe(true)
  })

  it('accepts only an explicit literal root-progress marker on public activities', () => {
    expect(AgentTranscriptItemSchema.parse({
      kind: 'activity',
      id: 'canvas-progress-1',
      label: 'Adding title cards',
      status: 'in-progress',
      rootProgress: true,
    })).toEqual({
      kind: 'activity',
      id: 'canvas-progress-1',
      label: 'Adding title cards',
      status: 'in-progress',
      rootProgress: true,
    })
    expect(AgentTranscriptItemSchema.safeParse({
      kind: 'activity',
      id: 'unsafe-progress-1',
      label: 'Command: print secrets',
      status: 'in-progress',
      rootProgress: false,
    }).success).toBe(false)
    expect(AgentTranscriptItemSchema.safeParse({
      kind: 'message',
      id: 'assistant-1',
      role: 'assistant',
      content: 'Safe message',
      rootProgress: true,
    }).success).toBe(false)
  })

  it('carries native root/child projection and durable terminal results on one stream', () => {
    expect(ConversationTurnEventSchema.parse({
      kind: 'agent.discovered',
      runId: 'run-1',
      node: {
        id: 'child-1',
        parentId: 'root-1',
        label: 'Canvas child',
        status: 'running',
        capabilities: { directInput: false, targetedStop: true },
      },
    })).toMatchObject({
      kind: 'agent.discovered',
      node: { parentId: 'root-1', capabilities: { targetedStop: true } },
    })
    expect(ConversationTurnEventSchema.parse({
      kind: 'completed',
      continuationReference: 'opaque-reference',
      parts: [{ kind: 'text', phase: 'final', text: 'Root answer' }],
    })).toMatchObject({ kind: 'completed', continuationReference: 'opaque-reference' })
  })

  it('accepts the durable Crystal turn identity with the new input and opaque continuation', () => {
    expect(CompleteConversationTurnInputSchema.parse({
      conversationId: 'conversation-1',
      conversationTitle: 'Netflix canvas',
      workspaceId: 'workspace-1',
      canvasTargetId: 'page-1',
      turnId: 'durable-turn-1',
      selectedModel: 'model-1',
      continuationReference: 'opaque-reference',
      text: 'Only this new prompt',
    })).toEqual({
      conversationId: 'conversation-1',
      conversationTitle: 'Netflix canvas',
      workspaceId: 'workspace-1',
      canvasTargetId: 'page-1',
      turnId: 'durable-turn-1',
      selectedModel: 'model-1',
      continuationReference: 'opaque-reference',
      text: 'Only this new prompt',
    })
    expect(CompleteConversationTurnInputSchema.safeParse({
      workspaceId: 'workspace-1',
      turnId: 'durable-turn-1',
      selectedModel: 'model-1',
      continuationReference: null,
      text: 'New prompt',
      messages: [{ role: 'assistant', content: 'replayed transcript' }],
    }).success).toBe(false)
  })

  it('does not reject a valid conversation because its display title is long', () => {
    expect(CompleteConversationTurnInputSchema.safeParse({
      conversationId: 'conversation-1',
      conversationTitle: 'A'.repeat(256),
      workspaceId: 'workspace-1',
      canvasTargetId: 'page-1',
      turnId: 'durable-turn-1',
      selectedModel: 'model-1',
      continuationReference: null,
      text: 'Continue',
    }).success).toBe(true)
  })

  it('returns only semantic text parts and an opaque continuation', () => {
    expect(CompleteConversationTurnResultSchema.parse({
      kind: 'completed',
      continuationReference: 'opaque-reference',
      parts: [{ kind: 'text', phase: 'unknown', text: 'Visible answer' }],
    })).toEqual({
      kind: 'completed',
      continuationReference: 'opaque-reference',
      parts: [{ kind: 'text', phase: 'unknown', text: 'Visible answer' }],
    })
    expect(CompleteConversationTurnResultSchema.safeParse({
      kind: 'completed',
      continuationReference: 'opaque-reference',
      parts: [{ kind: 'text', phase: 'final', text: 'Visible answer' }],
      usage: { totalTokens: 9 },
    }).success).toBe(false)

    expect(CompleteConversationTurnResultSchema.parse({
      kind: 'failed',
      continuationReference: null,
    })).toEqual({ kind: 'failed', continuationReference: null })

    expect(CompleteConversationTurnResultSchema.parse({
      kind: 'unavailable',
      continuationReference: 'opaque-reference',
    })).toEqual({
      kind: 'unavailable',
      continuationReference: 'opaque-reference',
    })
    expect(CompleteConversationTurnResultSchema.parse({
      kind: 'continuation-unavailable',
      continuationReference: 'opaque-reference',
    })).toEqual({
      kind: 'continuation-unavailable',
      continuationReference: 'opaque-reference',
    })
  })
})

describe('conversation turn failure codes', () => {
  it('carries a closed failure cause and refuses free text', () => {
    expect(CompleteConversationTurnResultSchema.parse({
      kind: 'failed',
      continuationReference: null,
      failureCode: 'design-run-failed',
    })).toEqual({
      kind: 'failed',
      continuationReference: null,
      failureCode: 'design-run-failed',
    })
    expect(CompleteConversationTurnResultSchema.safeParse({
      kind: 'failed',
      continuationReference: null,
      failureCode: 'Gemini said: quota exceeded for project 123',
    }).success).toBe(false)
    expect(ConversationTurnEventSchema.parse({
      kind: 'run.terminal',
      runId: 'run-1',
      outcome: 'failed',
      failureCode: 'model-timeout',
    })).toMatchObject({ failureCode: 'model-timeout' })
  })
})

describe('provider-neutral conversation deletion contract', () => {
  it('routes only the persisted model, workspace, and opaque continuation', () => {
    expect(DeleteConversationSessionInputSchema.parse({
      workspaceId: 'workspace-1',
      selectedModel: 'model-1',
      continuationReference: 'opaque-reference',
    })).toEqual({
      workspaceId: 'workspace-1',
      selectedModel: 'model-1',
      continuationReference: 'opaque-reference',
    })
    expect(DeleteConversationSessionInputSchema.safeParse({
      workspaceId: 'workspace-1',
      selectedModel: 'model-1',
      continuationReference: 'opaque-reference',
      provider: 'openai',
      threadId: 'provider-thread',
    }).success).toBe(false)
  })

  it.each(['deleted', 'unsupported', 'temporarily-unavailable'] as const)(
    'returns the sanitized %s outcome without provider metadata',
    (kind) => {
      expect(DeleteConversationSessionResultSchema.parse({ kind })).toEqual({
        kind,
      })
      expect(DeleteConversationSessionResultSchema.safeParse({
        kind,
        provider: 'openai',
      }).success).toBe(false)
    },
  )
})

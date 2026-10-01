import { describe, expect, it } from 'vitest'
import {
  AGENT_SESSION_NOTICE_CODES,
  AGENT_TURN_FAILURE_CODES,
  AgentSendMessageInputSchema,
  AgentSessionEventPayloadSchema,
  AgentSessionEventSchema,
  AgentSessionModelChoiceSchema,
  AgentSessionModelOptionSchema,
  AgentSessionSummarySchema,
  AgentTurnIdSchema,
} from './contract'

const asset = `sha256:${'a'.repeat(64)}`

describe('agent event vocabulary', () => {
  it.each([
    { kind: 'turn.queued', ordinal: 1, text: 'Make a hero', attachmentIds: [] },
    { kind: 'turn.started', ordinal: 1 },
    { kind: 'turn.completed' },
    { kind: 'turn.failed', code: 'model-rate-limited' },
    { kind: 'turn.cancelled' },
    { kind: 'message.delta', step: 0, attempt: 1, delta: 'Hel' },
    { kind: 'message.completed', step: 0, text: 'Hello' },
    { kind: 'tool.started', step: 1, toolCallId: 'c1', name: 'edit', subject: null, count: 3 },
    { kind: 'tool.completed', toolCallId: 'c1', name: 'edit', subject: 'Hero', count: 12, changedIds: ['a'], lint: { errorCount: 0, warningCount: 2 } },
    { kind: 'tool.failed', toolCallId: 'c1', name: 'edit', code: 'document-moved' },
    { kind: 'look.image', toolCallId: 'c2', assetRef: asset },
    { kind: 'review.lint', round: 1, errorCount: 2, warningCount: 0 },
    { kind: 'review.critique', round: 1, overall: 6.5, scores: { hierarchy: 7 }, fixes: [{ target: 'title', fix: 'Bigger.' }] },
    { kind: 'agent.spawned', childSessionId: 'child-1', frameId: 'f1' },
    { kind: 'agent.completed', childSessionId: 'child-1' },
    { kind: 'notice', code: 'critic-unavailable', severity: 'warning' },
  ])('accepts $kind', (payload) => {
    expect(AgentSessionEventPayloadSchema.parse(payload)).toEqual(payload)
  })

  it('refuses an unknown kind, an open failure code, prose and extra fields', () => {
    expect(AgentSessionEventPayloadSchema.safeParse({ kind: 'turn.exploded' }).success).toBe(false)
    expect(AgentSessionEventPayloadSchema.safeParse({ kind: 'turn.failed', code: 'Something broke' }).success).toBe(false)
    expect(AgentSessionEventPayloadSchema.safeParse({ kind: 'turn.completed', message: 'Done!' }).success).toBe(false)
    expect(AgentSessionEventPayloadSchema.safeParse({ kind: 'notice', code: 'turn-undone', severity: 'info' }).success).toBe(false)
  })

  it('keeps every code kebab-case and closed', () => {
    for (const code of [...AGENT_TURN_FAILURE_CODES, ...AGENT_SESSION_NOTICE_CODES]) expect(code).toMatch(/^[a-z][a-z0-9-]{1,63}$/)
    expect(new Set(AGENT_TURN_FAILURE_CODES).size).toBe(AGENT_TURN_FAILURE_CODES.length)
  })

  it('wraps a payload in a sequenced record', () => {
    const record = { seq: 3, turnId: 't1', sessionPath: [], payload: { kind: 'turn.completed' }, createdAt: '2026-10-01T10:00:00.000Z' }
    expect(AgentSessionEventSchema.parse(record)).toEqual(record)
    expect(AgentSessionEventSchema.safeParse({ ...record, seq: 0 }).success).toBe(false)
  })
})

describe('agent procedures', () => {
  it('refuses a turn id that could split a command id', () => {
    expect(AgentTurnIdSchema.safeParse('a:b').success).toBe(false)
    expect(AgentTurnIdSchema.safeParse('3f2a-x_1').success).toBe(true)
  })

  it('defaults attachments, trims text and bounds the message', () => {
    const parsed = AgentSendMessageInputSchema.parse({ sessionId: 's1', text: '  Make a hero  ', editorContext: { pageId: 'p1', selectedIds: [] } })
    expect(parsed).toEqual({ sessionId: 's1', text: 'Make a hero', attachmentIds: [], editorContext: { pageId: 'p1', selectedIds: [] } })
    expect(AgentSendMessageInputSchema.safeParse({ ...parsed, text: '   ' }).success).toBe(false)
    expect(AgentSendMessageInputSchema.safeParse({ ...parsed, text: 'x'.repeat(20_001) }).success).toBe(false)
    expect(AgentSendMessageInputSchema.safeParse({ ...parsed, attachmentIds: ['not-an-upload'] }).success).toBe(false)
  })

  it('names a device model by offering and connection, a Crystal model by id', () => {
    expect(AgentSessionModelChoiceSchema.parse({ kind: 'crystal', modelId: 'crystal:google-vertex:gemini-2.5-pro' }).kind).toBe('crystal')
    expect(AgentSessionModelChoiceSchema.parse({ kind: 'device', offeringId: 'device:codex:x', device: { deviceId: 'd', connectionId: 'c' } }).kind).toBe('device')
    expect(AgentSessionModelChoiceSchema.safeParse({ kind: 'device', offeringId: 'x' }).success).toBe(false)
  })

  it('describes models and sessions with explicit location and status', () => {
    expect(AgentSessionModelOptionSchema.safeParse({ id: 'crystal:e2e:scripted', displayName: 'Skrypt E2E', executionLocation: 'crystal', availability: 'available', vision: false }).success).toBe(true)
    expect(AgentSessionSummarySchema.safeParse({
      sessionId: 's1', documentId: 'd1', model: { id: 'crystal:e2e:scripted', executionLocation: 'crystal' },
      title: 'Make a hero', lastTurn: { turnId: 't1', status: 'running' }, createdAt: '2026-10-01T10:00:00.000Z',
    }).success).toBe(true)
  })
})

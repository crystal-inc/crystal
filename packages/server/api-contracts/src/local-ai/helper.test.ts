import { expect, it } from 'vitest';
import {
  LOCAL_AI_LIMITS,
  LocalAiDeviceFrameSchema,
  LocalAiEnvelopeSchema,
} from './execution';
import {
  LOCAL_AGENT_LIMITS,
  LocalAiHelperEnvelopeSchema,
  base64DecodedBytes,
  exceedsLocalAgentLimit,
  localAiHelperFrameBytes,
} from './helper';

it.each([
  {
    kind: 'provider-connect',
    provider: 'codex',
    request: { action: 'start', method: 'api', apiKey: 'fixture-only' },
  },
  { kind: 'provider-binaries', codex: '/owned/codex', claude: '/owned/claude' },
  { kind: 'provider-auth-startup' },
  { kind: 'provider-connection', result: { phase: 'cancelled' } },
])('keeps $kind confined to local helper transport', (payload) => {
  const frame = { version: 1, requestId: 'control', sequence: 0, payload };
  expect(LocalAiHelperEnvelopeSchema.safeParse(frame).success).toBe(true);
  expect(LocalAiEnvelopeSchema.safeParse(frame).success).toBe(false);
  expect(LocalAiDeviceFrameSchema.safeParse(payload).success).toBe(false);
});

it('keeps helper controls strict and retains execution envelope validation', () => {
  const header = { version: 1, requestId: 'control', sequence: 0 };
  expect(
    LocalAiHelperEnvelopeSchema.safeParse({
      ...header,
      payload: {
        kind: 'provider-binaries',
        codex: '/owned/codex',
        claude: '/owned/claude',
        argv: ['--unsafe'],
      },
    }).success,
  ).toBe(false);
  expect(
    LocalAiHelperEnvelopeSchema.safeParse({
      ...header,
      payload: { kind: 'canvas-response' },
    }).success,
  ).toBe(false);
  expect(
    LocalAiHelperEnvelopeSchema.safeParse({
      ...header,
      payload: { kind: 'discover' },
    }).success,
  ).toBe(true);
});

it.each([
  { kind: 'local-project-create', name: 'new-app' },
  { kind: 'local-project-create', directory: '/Users/example/Desktop/app' },
  {
    kind: 'local-project-created',
    project: { directory: '/Users/example/.crystal/projects/app' },
  },
  { kind: 'local-project-error', code: 'INSUFFICIENT_SPACE' },
])('keeps $kind local to the desktop helper', (payload) => {
  const frame = { version: 1, requestId: 'project', sequence: 0, payload };
  expect(LocalAiHelperEnvelopeSchema.safeParse(frame).success).toBe(true);
  expect(LocalAiEnvelopeSchema.safeParse(frame).success).toBe(false);
  expect(LocalAiDeviceFrameSchema.safeParse(payload).success).toBe(false);
});

const b64 = (bytes: number) => Buffer.alloc(bytes, 7).toString('base64');

it.each([
  { kind: 'agent-rpc', method: 'POST', path: '/agent/listSessions', headers: { 'content-type': 'application/json' }, body: b64(16) },
  { kind: 'agent-rpc', method: 'GET', path: '/agent/events?data=%7B%7D', headers: {}, body: '' },
  { kind: 'agent-rpc-head', status: 200, headers: { 'content-type': 'text/event-stream' } },
  { kind: 'agent-rpc-chunk', data: b64(1024) },
  { kind: 'agent-rpc-end' },
  { kind: 'agent-rpc-cancel', requestId: 'rpc-1' },
  { kind: 'document-open', documentId: 'doc-1', snapshot: b64(32) },
  { kind: 'document-update', documentId: 'doc-1', update: b64(8) },
  { kind: 'document-close', documentId: 'doc-1' },
  { kind: 'document-subscribe' },
  { kind: 'document-agent-update', documentId: 'doc-1', update: b64(8) },
  { kind: 'document-subscription-end' },
  { kind: 'document-resync-required', documentId: 'doc-1' },
  { kind: 'error', code: 'TOO_LARGE' },
])('round-trips the local agent payload $kind', (payload) => {
  const frame = { version: 1, requestId: 'agent', sequence: 3, payload };
  const parsed = LocalAiHelperEnvelopeSchema.safeParse(frame);
  expect(parsed.success).toBe(true);
  expect(parsed.data).toEqual(frame);
  expect(JSON.parse(JSON.stringify(parsed.data))).toEqual(frame);
});

it.each([
  { kind: 'agent-rpc', method: 'POST', path: 'agent/listSessions', headers: {}, body: '' },
  { kind: 'agent-rpc', method: 'TRACE', path: '/agent/listSessions', headers: {}, body: '' },
  { kind: 'agent-rpc', method: 'POST', path: '/agent', headers: {}, body: 'not base64!' },
  { kind: 'document-open', documentId: 'doc-1', snapshot: '' },
  { kind: 'document-update', documentId: 'doc-1', update: 'abc' },
  { kind: 'document-close', documentId: '' },
  { kind: 'agent-rpc-chunk', data: b64(LOCAL_AGENT_LIMITS.chunkBytes + 1) },
  { kind: 'document-subscribe', extra: true },
])('rejects a malformed local agent payload %#', (payload) => {
  const frame = { version: 1, requestId: 'agent', sequence: 0, payload };
  expect(LocalAiHelperEnvelopeSchema.safeParse(frame).success).toBe(false);
});

it('measures decoded base64 sizes against the local agent limits', () => {
  expect(LOCAL_AGENT_LIMITS).toMatchObject({
    documentBytes: 128 * 1024 * 1024,
    updateBytes: 16 * 1024 * 1024,
  });
  for (const size of [0, 1, 2, 3, 4, 5, 1000])
    expect(base64DecodedBytes(b64(size))).toBe(size);
  expect(exceedsLocalAgentLimit({ kind: 'document-update', documentId: 'd', update: b64(LOCAL_AGENT_LIMITS.updateBytes) })).toBe(false);
  expect(exceedsLocalAgentLimit({ kind: 'document-update', documentId: 'd', update: b64(LOCAL_AGENT_LIMITS.updateBytes + 1) })).toBe(true);
  expect(exceedsLocalAgentLimit({ kind: 'document-open', documentId: 'd', snapshot: b64(LOCAL_AGENT_LIMITS.updateBytes + 1) })).toBe(false);
  expect(exceedsLocalAgentLimit({ kind: 'agent-rpc', method: 'POST', path: '/a', headers: {}, body: b64(16) })).toBe(false);
});

it('admits document frames beyond the execution envelope so the helper can answer TOO_LARGE', () => {
  const header = { version: 1, requestId: 'open', sequence: 0 };
  // 40 MiB decoded encodes past the 48 MiB execution envelope.
  const snapshot = { ...header, payload: { kind: 'document-open', documentId: 'd', snapshot: b64(40 * 1024 * 1024) } };
  expect(LocalAiHelperEnvelopeSchema.safeParse(snapshot).success).toBe(true);
  const update = { ...header, payload: { kind: 'document-update', documentId: 'd', update: b64(40 * 1024 * 1024) } };
  expect(LocalAiHelperEnvelopeSchema.safeParse(update).success).toBe(true);
  expect(exceedsLocalAgentLimit(update.payload as never)).toBe(true);
  // Every other kind keeps the execution envelope.
  expect(localAiHelperFrameBytes('document-update')).toBe(LOCAL_AGENT_LIMITS.frameBytes);
  expect(localAiHelperFrameBytes('code-project')).toBe(LOCAL_AI_LIMITS.envelopeBytes);
});

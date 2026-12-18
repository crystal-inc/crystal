import { afterEach, expect, it, vi } from 'vitest';
import { sha256 } from '../../src/canonicalJson';
import { getDevTraceStore, installDevTrace } from '../../src/utils/devTrace';
import { traceAgentTransport } from '../../src/utils/agentTransportTrace';

afterEach(() => {
  getDevTraceStore()?.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('does no metadata work while tracing is disabled and ignores unknown stages', () => {
  const value = vi.fn(() => {
    throw new Error('must not read');
  });
  const metadata = Object.defineProperty({}, 'assignmentId', { get: value });
  expect(() =>
    traceAgentTransport('webview.assignment-received', metadata),
  ).not.toThrow();
  expect(value).not.toHaveBeenCalled();
  const store = installDevTrace();
  traceAgentTransport('secret user content' as never, {
    assignmentId: 'private',
  });
  expect(store.entries).toHaveLength(0);
});

it('emits only fixed metadata with hashed identities and independent clock coordinates', () => {
  const store = installDevTrace();
  const metadata = {
    assignmentId: '/private/assignment',
    operationId: 'secret operation',
    toolCallId: 'secret tool',
    sequence: 2,
    bytes: 15,
    imageCount: 1,
    queueDepth: 0,
    args: 'secret args',
    text: 'secret text',
    path: '/secret/path',
    error: new Error('secret error'),
  };
  traceAgentTransport('server.tool-result-ready', metadata);
  const details = store.entries[0]!.details;
  expect(store.entries[0]!.event).toBe('design-agent.transport');
  expect(details).toEqual({
    stage: 'server.tool-result-ready',
    utcMs: expect.any(Number),
    monotonicMs: expect.any(Number),
    clockId: expect.stringMatching(/^[a-f0-9]{16}$/),
    assignmentKey: sha256(metadata.assignmentId),
    operationKey: sha256(metadata.operationId),
    callKey: sha256(metadata.toolCallId),
    sequence: 2,
    bytes: 15,
    imageCount: 1,
    queueDepth: 0,
  });
  expect(Math.abs(Date.now() - Number(details.utcMs))).toBeLessThan(1000);
  const serialized = JSON.stringify(details);
  for (const secret of [
    '/private/assignment',
    'secret operation',
    'secret tool',
    'secret args',
    'secret text',
    '/secret/path',
    'secret error',
  ])
    expect(serialized).not.toContain(secret);
  traceAgentTransport('helper.continuation-entered');
  expect(store.entries[1]!.details.clockId).toBe(details.clockId);
  expect(Number(store.entries[1]!.details.monotonicMs)).toBeGreaterThanOrEqual(
    Number(details.monotonicMs),
  );
});

it('filters invalid numbers and data getters and captures only browser visibility and focus', () => {
  const store = installDevTrace();
  vi.stubGlobal('document', {
    visibilityState: 'hidden',
    hasFocus: () => false,
  });
  const getter = vi.fn(() => 'secret');
  const metadata = Object.defineProperty(
    { sequence: -1, bytes: Infinity, imageCount: 1.5, queueDepth: NaN },
    'assignmentId',
    { get: getter },
  );
  traceAgentTransport('webview.claim-start', metadata);
  expect(store.entries[0]!.details).toEqual({
    stage: 'webview.claim-start',
    utcMs: expect.any(Number),
    monotonicMs: expect.any(Number),
    clockId: expect.any(String),
    visibilityState: 'hidden',
    hasFocus: false,
  });
  expect(getter).not.toHaveBeenCalled();
});

it('never propagates diagnostic listener failures into execution', () => {
  installDevTrace().subscribe(() => {
    throw new Error('sink failure');
  });
  expect(() =>
    traceAgentTransport('provider.dynamic-tool-completed'),
  ).not.toThrow();
});

it('records terminal native classifications without retaining failure text or raw turn identity', () => {
  const store = installDevTrace();
  const metadata = {
    turnId: 'private-turn',
    adapterId: 'claude-code-cli',
    status: 'failed',
    reason: 'provider-error',
    message: 'private provider error',
    stderr: 'private stderr',
  };
  traceAgentTransport('server.native-turn-done', metadata);
  expect(store.entries[0]?.details).toEqual({
    stage: 'server.native-turn-done',
    utcMs: expect.any(Number),
    monotonicMs: expect.any(Number),
    clockId: expect.any(String),
    turnKey: sha256('private-turn'),
    adapterId: 'claude-code-cli',
    status: 'failed',
    reason: 'provider-error',
  });
  traceAgentTransport('server.native-turn-done', {
    adapterId: 'private adapter payload',
    status: 'private status payload',
    reason: 'private reason payload',
  });
  const serialized = JSON.stringify(store.entries);
  for (const text of [
    'private-turn',
    'private provider error',
    'private stderr',
    'private adapter payload',
    'private status payload',
    'private reason payload',
  ])
    expect(serialized).not.toContain(text);
});

it('labels ACP agents as acp and never records a registry id', () => {
  const store = installDevTrace();
  traceAgentTransport('server.native-turn-done', {
    adapterId: 'acp:private-registry-agent',
    status: 'completed',
  });
  traceAgentTransport('server.native-turn-done', { adapterId: 'acp:' });
  traceAgentTransport('server.native-turn-done', { adapterId: 'acp' });
  expect(store.entries[0]!.details.adapterId).toBe('acp');
  expect(store.entries[1]!.details.adapterId).toBeUndefined();
  expect(store.entries[2]!.details.adapterId).toBe('acp');
  expect(JSON.stringify(store.entries)).not.toContain('private-registry-agent');
});

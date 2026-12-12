import { describe, expect, it } from 'vitest';
import {
  AgentApiKeySchema,
  AgentConnectionRequestSchema,
  AgentConnectionResultSchema,
} from './connection';

const attemptId = 'c9963663-4d78-40e4-b97a-b1d53d35f9b5';

describe('AgentApiKeySchema', () => {
  it('accepts and trims a key the helper can store', () => {
    expect(AgentApiKeySchema.parse('  sk-test-12  ')).toBe('sk-test-12');
  });
  it.each(['', '   ', 'short', 'sk test', 'schlüssel', 'k'.repeat(8193)])(
    'rejects %j',
    (key) => {
      expect(AgentApiKeySchema.safeParse(key).success).toBe(false);
    },
  );
});

describe('AgentConnectionRequestSchema', () => {
  it.each([
    { action: 'start' },
    { action: 'start', methodId: 'oauth-personal' },
    { action: 'start', methodId: 'api', apiKey: 'sk-test-12' },
    { action: 'start', methodId: 'api', apiKey: 'sk-proj_AbC.12:3/4+5=' },
    { action: 'start', methodId: 'api', apiKey: '  sk-test-12  ' },
    { action: 'start', methodId: 'api', apiKey: 'k'.repeat(8192) },
    { action: 'status', attemptId },
    { action: 'cancel', attemptId },
  ])('parses %o', (request) => {
    expect(AgentConnectionRequestSchema.safeParse(request).success).toBe(true);
  });

  it.each([
    { action: 'start', methodId: 'm'.repeat(129) },
    { action: 'start', methodId: '' },
    { action: 'start', method: 'subscription' },
    { action: 'status', attemptId, methodId: 'oauth' },
    { action: 'cancel', attemptId: 'not-a-uuid' },
    { action: 'status' },
    { action: 'start', methodId: 'api', apiKey: '   ' },
    { action: 'start', methodId: 'api', apiKey: 'sk-test' },
    { action: 'start', methodId: 'api', apiKey: '  short  ' },
    { action: 'start', methodId: 'api', apiKey: '' },
    { action: 'start', methodId: 'api', apiKey: 'k'.repeat(8193) },
    { action: 'start', methodId: 'api', apiKey: 'sk test' },
    { action: 'start', methodId: 'api', apiKey: 'sk\ntest' },
    { action: 'start', methodId: 'api', apiKey: 'schlüssel' },
    { action: 'start', apiKey: 'sk-test-12' },
    { action: 'start', methodId: 'api', apiKey: 'sk-test', extra: true },
  ])('rejects %o', (request) => {
    expect(AgentConnectionRequestSchema.safeParse(request).success).toBe(false);
  });

  it('accepts a method id of 128 characters', () => {
    expect(
      AgentConnectionRequestSchema.safeParse({
        action: 'start',
        methodId: 'm'.repeat(128),
      }).success,
    ).toBe(true);
  });
});

describe('AgentConnectionResultSchema', () => {
  it.each([
    { phase: 'pending', attemptId },
    { phase: 'connected' },
    { phase: 'not-signed-in' },
    { phase: 'not-signed-in', loginCommand: 'gemini login' },
    { phase: 'cancelled' },
  ])('parses %o', (result) => {
    expect(AgentConnectionResultSchema.safeParse(result).success).toBe(true);
  });

  it.each([
    { phase: 'pending', attemptId, authUrl: 'https://example.com' },
    { phase: 'connected', method: 'oauth' },
    { phase: 'not-signed-in', loginCommand: '' },
    { phase: 'not-signed-in', loginCommand: 'x'.repeat(1025) },
    { phase: 'cancelled', reason: 'user' },
    { phase: 'failed' },
  ])('rejects %o', (result) => {
    expect(AgentConnectionResultSchema.safeParse(result).success).toBe(false);
  });
});

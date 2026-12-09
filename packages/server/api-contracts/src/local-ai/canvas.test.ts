import { expect, it } from 'vitest';
import { LocalAiCanvasRequestSchema } from './canvas';

const invoke = {
  operation: 'invoke' as const,
  deviceId: 'device-1',
  connectionId: 'connection-1',
  capability: 'a'.repeat(64),
  request: {
    kind: 'canvas-generation' as const,
    invocationId: 'invocation-1',
    prompt: 'A card',
  },
};

it('accepts only the five bound canvas operations and no executable or account fields', () => {
  expect(LocalAiCanvasRequestSchema.safeParse(invoke).success).toBe(true);
  expect(
    LocalAiCanvasRequestSchema.safeParse({ ...invoke, executable: '/bin/sh' })
      .success,
  ).toBe(false);
  expect(
    LocalAiCanvasRequestSchema.safeParse({ ...invoke, bearerToken: 'secret' })
      .success,
  ).toBe(false);
  expect(
    LocalAiCanvasRequestSchema.safeParse({ ...invoke, operation: 'observe' })
      .success,
  ).toBe(false);
  expect(
    LocalAiCanvasRequestSchema.safeParse({
      ...invoke,
      request: { ...invoke.request, workspaceId: 'foreign' },
    }).success,
  ).toBe(false);
});

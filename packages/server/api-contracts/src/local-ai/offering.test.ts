import { expect, it } from 'vitest';
import { AgentModelSummarySchema } from './discovery';
it('same runtime model has distinct device/crystal offers', () => {
  const device = AgentModelSummarySchema.parse({
    id: 'device:codex:model',
    displayName: 'Model',
    executionLocation: 'device',
    availability: 'available',
    continuationFamily: 'device:codex:v1',
  });
  const crystal = AgentModelSummarySchema.parse({
    id: 'crystal:api:model',
    displayName: 'Model',
    executionLocation: 'crystal',
    availability: 'available',
    continuationFamily: 'crystal:api:v1',
  });
  expect(device.id).not.toEqual(crystal.id);
  expect(device.continuationFamily).not.toEqual(crystal.continuationFamily);
});
it('carries explicit local model metadata without decoding offering identifiers', () => {
  const model = {
    id: 'opaque-arbitrary-id',
    displayName: 'Local',
    executionLocation: 'device',
    availability: 'available',
    deviceModel: {
      adapterId: 'codex-cli',
      runtimeModelId: 'runtime-model',
      capabilities: {
        streaming: true,
        tools: false,
        structuredOutput: true,
        vision: false,
      },
    },
  };
  expect(AgentModelSummarySchema.parse(model)).toEqual(model);
});

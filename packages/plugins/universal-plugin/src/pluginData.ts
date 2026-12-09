import type {
  PluginDataContractError,
  PluginDataContractResult,
} from '@crystal/plugin-runtime';

export class InvalidPluginDataError extends Error {
  readonly code = 'InvalidPluginData' as const;
  readonly detail: PluginDataContractError;
  constructor(detail: PluginDataContractError) {
    super(`Invalid plugin data: ${detail.kind}`);
    this.name = 'InvalidPluginDataError';
    this.detail = detail;
  }
}

export function assertValidPluginData(result: PluginDataContractResult): void {
  if (!result.ok) throw new InvalidPluginDataError(result.error);
}

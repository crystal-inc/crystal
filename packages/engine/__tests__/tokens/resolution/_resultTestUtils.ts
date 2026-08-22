import type { ResolutionResult } from '../../../src/tokens/resolution';

export function resolvedValue<T>(result: ResolutionResult<T>): T | undefined {
  return result.kind === 'Resolved' ? result.value : undefined;
}

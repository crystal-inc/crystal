import type { ResolutionResult } from '../../../src/variables/resolution';

export function resolvedValue<T>(result: ResolutionResult<T>): T | undefined {
  return result.kind === 'Resolved' ? result.value : undefined;
}

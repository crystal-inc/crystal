import type { GeometryProjectionResult } from './types';

export class EditGeometryRejectedError extends Error {}

/** Resource readiness can defer local geometry without rejecting the source edit. */
export function assertEditGeometryAdmissible(
  result: Pick<GeometryProjectionResult, 'diagnostics'>,
): void {
  const failures = result.diagnostics.filter(
    ({ kind }) =>
      kind !== 'resource-pending' && kind !== 'text-measurement-limit',
  );
  if (failures.length > 0) {
    throw new EditGeometryRejectedError(
      `Edit geometry did not converge: ${failures.map(({ kind }) => kind).join(', ')}`,
    );
  }
}

import { devTrace } from '@repo/shared';
import type {
  GeometryProjectionDiagnostic,
  GeometryProjectionResult,
} from './types';

export class EditGeometryRejectedError extends Error {}

/**
 * A layout still moving at its pass cap, or repeating a cycle. Its result
 * carries no geometry patches: the source edit stands and the island keeps the
 * geometry it stores — what frames and the render wire show for it — rather
 * than one layout that never settles vetoing every edit inside it.
 */
export function isUnsettledLayoutDiagnostic(
  diagnostic: Pick<GeometryProjectionDiagnostic, 'kind'>,
): boolean {
  return diagnostic.kind === 'non-convergence' || diagnostic.kind === 'cycle';
}

/** Resource readiness and an unsettled layout defer local geometry without rejecting the source edit. */
export function assertEditGeometryAdmissible(
  result: Pick<GeometryProjectionResult, 'diagnostics'>,
): void {
  const failures = result.diagnostics.filter(
    (diagnostic) =>
      diagnostic.kind !== 'resource-pending' &&
      diagnostic.kind !== 'text-measurement-limit' &&
      !isUnsettledLayoutDiagnostic(diagnostic),
  );
  if (failures.length > 0) {
    throw new EditGeometryRejectedError(
      `Edit geometry did not converge: ${failures.map(({ kind }) => kind).join(', ')}`,
    );
  }
  traceUnsettledLayout(result, 'edit');
}

/**
 * The diagnostics that refuse a commit's derived geometry. An unsettled layout
 * never does; a text measurement over budget does unless the caller hands the
 * deferred text to later frames.
 */
export function blockingCommitDiagnostics(
  result: Pick<GeometryProjectionResult, 'diagnostics'>,
  options: { readonly defersText: boolean },
): readonly GeometryProjectionDiagnostic[] {
  return result.diagnostics.filter(
    (diagnostic) =>
      !isUnsettledLayoutDiagnostic(diagnostic) &&
      !(options.defersText && diagnostic.kind === 'text-measurement-limit'),
  );
}

const MAX_TRACED_UNSETTLED_IDS = 16;

/** Report an unsettled layout a commit or edit kept stored geometry for. */
export function traceUnsettledLayout(
  result: Pick<GeometryProjectionResult, 'diagnostics'>,
  site: 'commit' | 'edit',
): void {
  const unsettled = result.diagnostics.filter(isUnsettledLayoutDiagnostic);
  if (unsettled.length === 0) return;
  devTrace('scene-geometry.layout-unsettled', () => ({
    site,
    kinds: unsettled.map(({ kind }) => kind),
    affectedIds: unsettled
      .flatMap(({ affectedIds }) => affectedIds)
      .slice(0, MAX_TRACED_UNSETTLED_IDS),
  }));
}

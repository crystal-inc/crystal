import type { PreparedCandidateResourceBundleV1 } from '../operations/candidate/preparedCandidateResourceStore';
import type { WorkspaceDoc } from '../design-document/WorkspaceDoc';

export class WorkspaceRevisionConflictError extends Error {
  readonly code = 'workspace-revision-conflict' as const;
  readonly expectedRevision: string;
  readonly actualRevision: string;

  constructor(expectedRevision: string, actualRevision: string) {
    super('Workspace changed after the draft preview was installed');
    this.name = 'WorkspaceRevisionConflictError';
    this.expectedRevision = expectedRevision;
    this.actualRevision = actualRevision;
  }
}

/** Commit trusted run-owned candidate bodies with the candidate's one labeled action. */
export function atomicWithPreparedCandidateResources<T>(
  doc: WorkspaceDoc,
  label: string,
  expectedRevision: string,
  resources: PreparedCandidateResourceBundleV1,
  fn: () => T | Promise<T>,
): Promise<T> {
  return doc.atomic(label, () => {
    const actualRevision = doc.getRevision();
    if (actualRevision !== expectedRevision) {
      throw new WorkspaceRevisionConflictError(
        expectedRevision,
        actualRevision,
      );
    }
    doc.stagePreparedCandidateResourcesForAtomic(resources);
    return fn();
  });
}

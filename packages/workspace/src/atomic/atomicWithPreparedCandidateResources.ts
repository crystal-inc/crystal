import type { PreparedCandidateResourceBundleV1 } from '../operations/candidate/preparedCandidateResourceStore';
import type { WorkspaceDoc } from '../doc/WorkspaceDoc';

/** Commit trusted run-owned candidate bodies with the candidate's one labeled action. */
export function atomicWithPreparedCandidateResources<T>(
  doc: WorkspaceDoc,
  label: string,
  resources: PreparedCandidateResourceBundleV1,
  fn: () => T | Promise<T>,
): Promise<T> {
  return doc.atomic(label, () => {
    doc.stagePreparedCandidateResourcesForAtomic(resources);
    return fn();
  });
}

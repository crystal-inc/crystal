import type {
  FrontierArtifactKindV1,
  OwnerScopedArtifactRefV1,
} from '../../../contracts/frontier-run'
import { ArtifactAccessDeniedError } from './frontier-run.errors'

export interface AuthenticatedPrincipal {
  readonly tenantId: string
  readonly workspaceId: string
  readonly ownerId: string
  readonly principalId: string
}

export type ArtifactReadPurpose = 'read' | 'preview' | 'commit'

export interface AssertArtifactReadableInput {
  readonly principal: AuthenticatedPrincipal
  readonly ref: OwnerScopedArtifactRefV1
  readonly runId: string
  readonly expectedKind: FrontierArtifactKindV1
  readonly expectedSha256: string
  readonly nowIso: string
  readonly purpose?: ArtifactReadPurpose
  /** The immutable task's target workspace; required for `preview` and `commit`. */
  readonly taskTargetWorkspaceId?: string
}

/**
 * §10.8:2251–2253, enforced clause by clause:
 *
 *   "Every artifact dereference validates the authenticated principal plus exact tenant, workspace,
 *    owner, run, kind, expiry, and hash. Preview and commit additionally match the immutable task's
 *    target workspace. Possession of an artifact ID or a matching `ownerId` alone never authorizes
 *    a read."
 *
 * Every check is an equality against a value the CALLER did not supply from the artifact itself —
 * the run id comes from the aggregate, the clock from a port. That is what makes "possession never
 * authorizes" true rather than aspirational.
 *
 * `expectedSha256` is the one clause whose strength depends on the caller. A caller that carries an
 * INDEPENDENT digest expectation (a commit capability naming the snapshot it authorizes, P4's case)
 * gets a real integrity check. `readArtifact` below has no such second source — it passes the ref's
 * own digest, so for that path this clause is satisfied trivially and the authorization rests on the
 * other six. Keeping the parameter is what lets P3/P4 supply the real expectation without a second
 * guard.
 */
export function assertArtifactReadable(
  input: AssertArtifactReadableInput,
): void {
  const { principal, ref } = input
  const deny = (what: string): never => {
    throw new ArtifactAccessDeniedError(
      `artifact ${ref.artifactId} denied for principal ${principal.principalId}: ${what}`,
    )
  }

  if (ref.tenantId !== principal.tenantId) deny('tenant mismatch')
  if (ref.workspaceId !== principal.workspaceId) deny('workspace mismatch')
  if (ref.ownerId !== principal.ownerId) deny('owner mismatch')
  if (ref.runId !== input.runId) deny('run mismatch')
  if (ref.kind !== input.expectedKind)
    deny(`kind mismatch (expected ${input.expectedKind})`)
  if (ref.sha256 !== input.expectedSha256) deny('hash mismatch')

  if (Date.parse(ref.expiresAt) <= Date.parse(input.nowIso))
    deny('artifact expired')

  const purpose = input.purpose ?? 'read'
  if (purpose === 'preview' || purpose === 'commit') {
    if (input.taskTargetWorkspaceId === undefined) {
      deny(`${purpose} requires the task target workspace`)
    }
    if (input.taskTargetWorkspaceId !== ref.workspaceId)
      deny('task target workspace mismatch')
  }
}

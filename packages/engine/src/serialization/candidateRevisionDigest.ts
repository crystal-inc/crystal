import {
  cloneCanonicalJson,
  deepFreeze,
  hashCanonicalJsonValue,
} from '@repo/shared';
import {
  decodeCandidateResourceManifest,
  type CandidateResourceManifestV1,
} from './candidateResourceManifest';

const CANDIDATE_REVISION_DIGEST_DOMAIN =
  'crystal:candidate-revision-payload:v1';

export interface CandidateRevisionPayloadInputV1<
  Operations = unknown,
  Snapshot = unknown,
> {
  readonly rootIds: readonly string[];
  readonly operations: Operations;
  readonly snapshot: Snapshot;
  readonly resources: unknown;
}

export interface CandidateRevisionPayloadV1<
  Operations = unknown,
  Snapshot = unknown,
> {
  readonly rootIds: readonly string[];
  readonly operations: Operations;
  readonly snapshot: Snapshot;
  readonly resources: CandidateResourceManifestV1;
}

export interface PreparedCandidateRevisionPayloadV1<
  Operations = unknown,
  Snapshot = unknown,
> {
  readonly payload: CandidateRevisionPayloadV1<Operations, Snapshot>;
  readonly revisionDigest: `sha256:${string}`;
}

/**
 * Own and freeze the exact canonical payload before deriving its authority digest.
 *
 * The returned payload and digest are one capability: callers retain the owned value,
 * never the mutable object that arrived over a transport boundary. Transport lineage,
 * diagnostics and raw resource bodies are deliberately outside this seam.
 */
export function prepareCandidateRevisionPayload<Operations, Snapshot>(
  input: CandidateRevisionPayloadInputV1<Operations, Snapshot>,
): PreparedCandidateRevisionPayloadV1<Operations, Snapshot> {
  const payload = deepFreeze<CandidateRevisionPayloadV1<Operations, Snapshot>>({
    rootIds: cloneCanonicalJson([...input.rootIds], {
      label: 'candidate revision rootIds',
    }),
    operations: cloneCanonicalJson(input.operations, {
      label: 'candidate revision operations',
    }),
    snapshot: cloneCanonicalJson(input.snapshot, {
      label: 'candidate revision snapshot',
    }),
    resources: decodeCandidateResourceManifest(input.resources),
  });
  const revisionDigest = hashCanonicalJsonValue({
    domain: CANDIDATE_REVISION_DIGEST_DOMAIN,
    payload,
  }) as `sha256:${string}`;
  return Object.freeze({ payload, revisionDigest });
}

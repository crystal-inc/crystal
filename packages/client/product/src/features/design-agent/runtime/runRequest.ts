import {
  RunRequestSchema,
  type ClientCapabilitiesV1,
  type GestureInputV1,
  type ReferenceUseRequestV1,
  type RequestEvidenceRefV1,
  type RequestedDesignScopeV1,
  type RunDestinationV1,
  type RunRequestV1,
  type RunStartPolicyV1,
  type UserConstraintV1,
} from '@repo/api-contracts';

export type AuthoritativeWorkspaceHeadV1 = Readonly<{
  serverSequence: number;
  stateHash: string;
}>;

/**
 * Everything a start needs, split by who is entitled to state it.
 *
 * Identity, head, destination, scope, selection, gestures, evidence,
 * references, protections and constraints are the client's observations of the
 * open document. The budget, the legal policy ranges and the digest they are
 * bound by are the SERVER's, carried here as the published policy rather than
 * as loose numbers — there is deliberately no field a caller could fill with a
 * locally invented budget.
 */
export type DesignRunRequestSnapshotV1 = Readonly<{
  authoringMode?: RunRequestV1['authoringMode'];
  requestedModel?: string;
  applicationMode?: RunRequestV1['applicationMode'];
  /** Absent: a candidate run, as every request before crystal authoring was. */
  authoring?: RunRequestV1['authoring'];
  /** Page roots handed to a crystal run at start. */
  ownedRootIds?: readonly string[];
  requestId: string;
  canvasInvocation?: RunRequestV1['canvasInvocation'];
  workspaceId: string;
  projectId?: string;
  documentId: string;
  logicalPageId?: string;
  destination: RunDestinationV1;
  authoritativeHead: AuthoritativeWorkspaceHeadV1 | null;
  requestedScope: RequestedDesignScopeV1;
  selectedEntityIds: readonly string[];
  gestureInputs: readonly GestureInputV1[];
  attachments: readonly RequestEvidenceRefV1[];
  references: readonly ReferenceUseRequestV1[];
  protectedEntityIds: readonly string[];
  explicitConstraints: readonly UserConstraintV1[];
  autonomy: RunRequestV1['autonomy'];
  latencyPriority: RunRequestV1['latencyPriority'];
  requestedDiversity: RunRequestV1['requestedDiversity'];
  explanationDepth: RunRequestV1['explanationDepth'];
  /** The server-published start policy this request is assembled against. */
  startPolicy: RunStartPolicyV1 | null;
  clientCapabilities: ClientCapabilitiesV1;
}>;

export type DesignRunRequestErrorCode =
  | 'AUTHORITATIVE_WORKSPACE_HEAD_UNAVAILABLE'
  | 'START_POLICY_UNAVAILABLE'
  | 'POLICY_OPTION_NOT_PUBLISHED'
  | 'EVIDENCE_OWNER_SCOPE_MISMATCH'
  | 'EVIDENCE_COUNT_EXCEEDS_POLICY';

const REQUEST_ERROR_MESSAGES: Readonly<
  Record<DesignRunRequestErrorCode, string>
> = Object.freeze({
  AUTHORITATIVE_WORKSPACE_HEAD_UNAVAILABLE:
    'A verified server workspace head is required to start a design run',
  START_POLICY_UNAVAILABLE:
    'The server-published start policy is required to start a design run',
  POLICY_OPTION_NOT_PUBLISHED:
    'A selected policy option is not published by the server start policy',
  EVIDENCE_OWNER_SCOPE_MISMATCH:
    'Evidence must be owned by this request, workspace and document',
  EVIDENCE_COUNT_EXCEEDS_POLICY:
    'More evidence was attached than the server start policy permits',
});

export class DesignRunRequestError extends Error {
  readonly code: DesignRunRequestErrorCode;

  constructor(
    code: DesignRunRequestErrorCode = 'AUTHORITATIVE_WORKSPACE_HEAD_UNAVAILABLE',
  ) {
    super(REQUEST_ERROR_MESSAGES[code]);
    this.name = 'DesignRunRequestError';
    this.code = code;
  }
}

function requirePublished<Value>(
  published: readonly Value[],
  selected: Value,
): Value {
  if (!published.includes(selected)) {
    throw new DesignRunRequestError('POLICY_OPTION_NOT_PUBLISHED');
  }
  return selected;
}

export function buildRunRequest(
  snapshot: DesignRunRequestSnapshotV1,
  userText: string,
): RunRequestV1 {
  if (snapshot.authoritativeHead === null) {
    throw new DesignRunRequestError('AUTHORITATIVE_WORKSPACE_HEAD_UNAVAILABLE');
  }
  const policy = snapshot.startPolicy;
  if (policy === null) {
    throw new DesignRunRequestError('START_POLICY_UNAVAILABLE');
  }
  if (snapshot.attachments.length > policy.maxEvidenceCount) {
    throw new DesignRunRequestError('EVIDENCE_COUNT_EXCEEDS_POLICY');
  }
  // The schema refuses a foreign attachment too. Checking it here first gives
  // the surface a named reason instead of a parse failure, and keeps a ref
  // belonging to another request, workspace or document from ever reaching the
  // wire.
  for (const attachment of snapshot.attachments) {
    if (
      attachment.ownerScope.requestId !== snapshot.requestId ||
      attachment.ownerScope.workspaceId !== snapshot.workspaceId ||
      attachment.ownerScope.documentId !== snapshot.documentId
    ) {
      throw new DesignRunRequestError('EVIDENCE_OWNER_SCOPE_MISMATCH');
    }
  }

  return RunRequestSchema.parse({
    ...(snapshot.authoringMode === undefined || snapshot.authoringMode === 'AUTO'
      ? {}
      : { authoringMode: snapshot.authoringMode }),
    ...(snapshot.applicationMode === undefined
      ? {}
      : { applicationMode: snapshot.applicationMode }),
    schemaVersion: 1,
    requestId: snapshot.requestId,
    ...(snapshot.canvasInvocation
      ? { canvasInvocation: snapshot.canvasInvocation }
      : {}),
    workspaceId: snapshot.workspaceId,
    ...(snapshot.projectId === undefined
      ? {}
      : { projectId: snapshot.projectId }),
    documentId: snapshot.documentId,
    ...(snapshot.logicalPageId === undefined
      ? {}
      : { logicalPageId: snapshot.logicalPageId }),
    destination: snapshot.destination,
    observedDocumentHead: snapshot.authoritativeHead,
    requestedScope: snapshot.requestedScope,
    userText,
    ...(snapshot.requestedModel === undefined
      ? {}
      : { requestedModel: snapshot.requestedModel }),
    selectedEntityIds: [...snapshot.selectedEntityIds],
    gestureInputs: [...snapshot.gestureInputs],
    attachments: [...snapshot.attachments],
    references: [...snapshot.references],
    protectedEntityIds: [...snapshot.protectedEntityIds],
    explicitConstraints: [...snapshot.explicitConstraints],
    autonomy: requirePublished(policy.autonomyOptions, snapshot.autonomy),
    latencyPriority: requirePublished(
      policy.latencyOptions,
      snapshot.latencyPriority,
    ),
    requestedDiversity: requirePublished(
      policy.diversityOptions,
      snapshot.requestedDiversity,
    ),
    explanationDepth: requirePublished(
      policy.explanationOptions,
      snapshot.explanationDepth,
    ),
    budget: policy.budget,
    clientCapabilities: snapshot.clientCapabilities,
    policyDefaultsHash: policy.policyDefaultsHash,
    ...(snapshot.authoring === undefined
      ? {}
      : { authoring: snapshot.authoring }),
    ...(snapshot.ownedRootIds === undefined
      ? {}
      : { ownedRootIds: [...snapshot.ownedRootIds] }),
  });
}

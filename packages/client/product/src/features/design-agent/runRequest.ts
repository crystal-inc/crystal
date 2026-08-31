import {
  RunRequestSchema,
  type ClientCapabilitiesV1,
  type GestureInputV1,
  type ReferenceUseRequestV1,
  type RequestEvidenceRefV1,
  type RequestedDesignScopeV1,
  type RunBudgetV1,
  type RunDestinationV1,
  type RunRequestV1,
  type UserConstraintV1,
} from '@repo/api-contracts';

export type AuthoritativeWorkspaceHeadV1 = Readonly<{
  serverSequence: number;
  stateHash: string;
}>;

export type DesignRunRequestSnapshotV1 = Readonly<{
  requestId: string;
  workspaceId: string;
  projectId?: string;
  documentId: string;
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
  budget: RunBudgetV1;
  clientCapabilities: ClientCapabilitiesV1;
}>;

export class DesignRunRequestError extends Error {
  readonly code = 'AUTHORITATIVE_WORKSPACE_HEAD_UNAVAILABLE';

  constructor() {
    super('A verified server workspace head is required to start a design run');
    this.name = 'DesignRunRequestError';
  }
}

export function buildRunRequest(
  snapshot: DesignRunRequestSnapshotV1,
  userText: string,
): RunRequestV1 {
  if (snapshot.authoritativeHead === null) {
    throw new DesignRunRequestError();
  }

  return RunRequestSchema.parse({
    schemaVersion: 1,
    requestId: snapshot.requestId,
    workspaceId: snapshot.workspaceId,
    ...(snapshot.projectId === undefined
      ? {}
      : { projectId: snapshot.projectId }),
    documentId: snapshot.documentId,
    destination: snapshot.destination,
    observedDocumentHead: snapshot.authoritativeHead,
    requestedScope: snapshot.requestedScope,
    userText,
    selectedEntityIds: [...snapshot.selectedEntityIds],
    gestureInputs: [...snapshot.gestureInputs],
    attachments: [...snapshot.attachments],
    references: [...snapshot.references],
    protectedEntityIds: [...snapshot.protectedEntityIds],
    explicitConstraints: [...snapshot.explicitConstraints],
    autonomy: snapshot.autonomy,
    latencyPriority: snapshot.latencyPriority,
    requestedDiversity: snapshot.requestedDiversity,
    explanationDepth: snapshot.explanationDepth,
    budget: snapshot.budget,
    clientCapabilities: snapshot.clientCapabilities,
  });
}

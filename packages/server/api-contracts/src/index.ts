import { productAnalyticsContract } from './product-analytics/contract';
import type { ContractRouterClient } from '@orpc/contract';
import { teamsContract } from './teams/contract';
import { catalogContract } from './catalog/contract';
import { sharingContract } from './sharing/contract';
import { notificationsContract } from './notifications/contract';
import { captureContract } from './capture/contract';
import { agentContract } from './agent/contract';
import {
  hostedAgentDocumentContract,
  hostedExternalDocumentContract,
} from './agent/hosted-document';
import { localAiContract } from './local-ai/contract';
import { profileContract } from './profile/contract';
import { onboardingContract } from './onboarding/contract';
import { tourContract } from './tour/contract';
import { appUsageContract } from './app-usage/contract';
import { imageSearchContract } from './image-search/contract';
import { designConnectionsContract } from './design-connections/contract';

export * from './image-search/contract';
export * from './design-connections/contract';
export * from './auth/refresh';
export * from './web-import/layer-tree';
export * from './capture/diagnostics';
export * from './capture/contract';
export * from './agent/contract';
export * from './agent/message-delivery';
export * from './agent/hosted-document';
export * from './agent/context-compaction';
export * from './agent/device-recovery';
export * from './agent/attachments';
export * from './plugin-network/contract';
export * from './local-ai/discovery';
export * from './local-ai/providers/identity';
export * from './local-ai/agents/access-modes';
export * from './local-ai/agents/history-before-copy';
export * from './local-ai/agents/hosted-library';
export * from './local-ai/agents/catalog';
export * from './local-ai/agents/connection';
export * from './local-ai/user-mcp';
export * from './local-ai/agents/identity';
export * from './local-ai/agents/install';
export * from './local-ai/agent-requests';
export * from './local-ai/offering';
export * from './local-ai/execution';
export * from './local-ai/code-project';
export * from './browser';
export * from './compatibility/browser/index';
export * from './local-ai/contract';
export * from './profile/contract';
export * from './onboarding/contract';
export * from './onboarding/flow';
export * from './tour/contract';
export * from './app-usage/contract';
export * from './workspace-realtime/protocol';
export * from './workspace-realtime/author';
export * from './workspace-realtime/collaboration';
export * from './workspace-realtime/compact';
export * from './product-access/types';
export * from './document-ops/contract';

/**
 * The namespaced registry of every backend feature's contract: the ONE shape the server mounts
 * (namespaced, `main/router.ts`) and the web client is typed off (a single client off the whole
 * contract). Grows by feature, one entry each:
 *
 *   export const apiContract = { agent: agentContract, capture: captureContract }
 *
 */
type ApiContract = {
  teams: typeof teamsContract;
  catalog: typeof catalogContract;
  sharing: typeof sharingContract;
  notifications: typeof notificationsContract;
  agent: typeof agentContract;
  agentDocument: typeof hostedAgentDocumentContract;
  externalDocument: typeof hostedExternalDocumentContract;
  localAi: typeof localAiContract;
  capture: typeof captureContract;
  profile: typeof profileContract;
  onboarding: typeof onboardingContract;
  tour: typeof tourContract;
  appUsage: typeof appUsageContract;
  designConnections: typeof designConnectionsContract;
  productAnalytics: typeof productAnalyticsContract;
  imageSearch: typeof imageSearchContract;
};

export const apiContract: ApiContract = {
  teams: teamsContract,
  catalog: catalogContract,
  sharing: sharingContract,
  notifications: notificationsContract,
  agent: agentContract,
  agentDocument: hostedAgentDocumentContract,
  externalDocument: hostedExternalDocumentContract,
  localAi: localAiContract,
  capture: captureContract,
  profile: profileContract,
  onboarding: onboardingContract,
  tour: tourContract,
  appUsage: appUsageContract,
  designConnections: designConnectionsContract,
  productAnalytics: productAnalyticsContract,
  imageSearch: imageSearchContract,
};

export type {
  ProviderConnectionRequest,
  ProviderConnectionResult,
} from './local-ai/provider-connection';

export { localAiDiscoveryContract } from './local-ai/contract';

export {
  documentDepartureDecisionsSchema,
  teamDepartureDecisionsSchema,
  accountDeletionRequestSchema,
  accountDeletionReviewSchema,
  type DocumentDepartureDecision,
  type TeamDepartureDecision,
  type AccountDeletionReview,
  type AccountDeletionRequest,
} from './account-deletion';

export {
  emailChangeRequestSchema,
  type EmailChangeRequest,
} from './email-change';

export * from './catalog/types';
export * from './account-email';

export * from './catalog/contract';
export * from './catalog/preview';
export * from './teams/types';
export * from './teams/contract';
export * from './sharing/types';
export * from './sharing/contract';
export * from './notifications/types';
export * from './notifications/contract';

/** Typed client of the shared root contract, usable by neutral adapters. */
export type ApiContractClient = ContractRouterClient<typeof apiContract>;

export * from './agent/artifacts';
export * from './agent/chat-components';
export * from './local-ai/files';

export {
  canvasReference,
  splitCanvasReferences,
  type CanvasReference,
} from './agent/canvasReference';
export {
  AgentFileMentionSchema,
  type AgentFileMention,
} from './agent/fileMentions';

export {
  agentModelInputId,
  agentTurnIdFromModelInputId,
} from './agent/modelInputIdentity';
export {
  LOCAL_AI_LEGACY_NATIVE_INPUT_MAX_UNITS,
  NativeTurnEventSchema,
  NativeUserContentPartSchema,
  UsageLimitResetsAtSchema,
  type NativeTurnEvent,
  type NativeUserContentPart,
} from './local-ai/native-turn';

export * from './product-analytics/contract';
export * from './product-analytics/importWarnings';
export * from './product-analytics/importFailures';

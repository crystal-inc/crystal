import { captureContract } from './capture/contract';
import { aiContract } from './ai/contract';
import { localAiContract } from './local-ai/contract';
import { specializedWorkContract } from './specialized-work/contract';
import { frontierRunContractV2 } from './frontier-run/v2/contract';
import { canvasAutocompleteContract } from './canvas-autocomplete/contract';
import { profileContract } from './profile/contract';
import { onboardingContract } from './onboarding/contract';
import { appUsageContract } from './app-usage/contract';

export * from './web-import/layer-tree';
export * from './capture/diagnostics';
export * from './capture/contract';
export * from './frontier-run/v2';
export * from './plugin-network/contract';
export * from './ai/contract';
export * from './local-ai/providers/identity';
export * from './local-ai/offering';
export * from './local-ai/execution';
export * from './local-ai/contract';
export * from './local-ai/canvas';
export * from './canvas-autocomplete/contract';
export * from './profile/contract';
export * from './onboarding/contract';
export * from './onboarding/flow';
export * from './app-usage/contract';
export * from './workspace-realtime/protocol';
export * from './workspace-realtime/author';

/**
 * The namespaced registry of every backend feature's contract — the ONE shape the server mounts
 * (namespaced, `main/router.ts`) and the web client is typed off (a single client off the whole
 * contract). Grows by feature, one entry each:
 *
 *   export const apiContract = { capture: captureContract, ai: aiContract, documents: documentsContract }
 *
 * `frontierRun` is the frozen authenticated v2 design-run contract; the legacy draft/accept/commit
 * surface is deliberately not published here.
 */
type ApiContract = {
  ai: typeof aiContract;
  localAi: typeof localAiContract;
  specializedWork: typeof specializedWorkContract;
  capture: typeof captureContract;
  frontierRun: typeof frontierRunContractV2;
  canvasAutocomplete: typeof canvasAutocompleteContract;
  profile: typeof profileContract;
  onboarding: typeof onboardingContract;
  appUsage: typeof appUsageContract;
};

export const apiContract: ApiContract = {
  ai: aiContract,
  localAi: localAiContract,
  specializedWork: specializedWorkContract,
  capture: captureContract,
  frontierRun: frontierRunContractV2,
  canvasAutocomplete: canvasAutocompleteContract,
  profile: profileContract,
  onboarding: onboardingContract,
  appUsage: appUsageContract,
};

export {
  boundCanvasWorkReport,
  canvasWorkVerificationReport,
  type CanvasWorkReport,
} from './specialized-work/contract';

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

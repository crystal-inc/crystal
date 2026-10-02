import { captureContract } from './capture/contract';
import { agentContract } from './agent/contract';
import { localAiContract } from './local-ai/contract';
import { canvasAutocompleteContract } from './canvas-autocomplete/contract';
import { profileContract } from './profile/contract';

export * from './web-import/layer-tree';
export * from './capture/diagnostics';
export * from './capture/contract';
export * from './agent/contract';
export * from './agent/attachments';
export * from './plugin-network/contract';
export * from './local-ai/discovery';
export * from './local-ai/offering';
export * from './local-ai/execution';
export * from './local-ai/contract';
export * from './canvas-autocomplete/contract';
export * from './profile/contract';
export * from './workspace-realtime/protocol';
export * from './workspace-realtime/author';

/**
 * The namespaced registry of every backend feature's contract — the ONE shape the server mounts
 * (namespaced, `main/router.ts`) and the web client is typed off (a single client off the whole
 * contract). Grows by feature, one entry each:
 *
 *   export const apiContract = { agent: agentContract, capture: captureContract }
 *
 */
type ApiContract = {
  agent: typeof agentContract;
  localAi: typeof localAiContract;
  capture: typeof captureContract;
  canvasAutocomplete: typeof canvasAutocompleteContract;
  profile: typeof profileContract;
};

export const apiContract: ApiContract = {
  agent: agentContract,
  localAi: localAiContract,
  capture: captureContract,
  canvasAutocomplete: canvasAutocompleteContract,
  profile: profileContract,
};

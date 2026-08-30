import { captureContract } from './capture/contract';
import { frontierDevContract } from './frontier-dev/contract';
import { aiContract } from './ai/contract';
import { frontierRunContractV2 } from './frontier-run/v2/contract';

export * from './web-import/layer-tree';
export * from './capture/diagnostics';
export * from './capture/contract';
export * from './frontier-dev/contract';
export * from './frontier-run/v2';
export * from './plugin-network/contract';
export * from './ai/contract';

/**
 * The namespaced registry of every backend feature's contract — the ONE shape the server mounts
 * (namespaced, `main/router.ts`) and the web client is typed off (a single client off the whole
 * contract). Grows by feature, one entry each:
 *
 *   export const apiContract = { capture: captureContract, ai: aiContract, documents: documentsContract }
 */
type ApiContract = {
  ai: typeof aiContract;
  capture: typeof captureContract;
  frontierDev: typeof frontierDevContract;
  frontierRun: typeof frontierRunContractV2;
};

export const apiContract: ApiContract = {
  ai: aiContract,
  capture: captureContract,
  frontierDev: frontierDevContract,
  frontierRun: frontierRunContractV2,
};

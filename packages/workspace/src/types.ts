/**
 * Cross-layer bridge for per-user variable UI state.
 *
 * `activeModes` and derived `setStatuses` are per-user (§3.7). They live in
 * `apps/web`'s Zustand store so each client sees their own theme context.
 * `@repo/workspace` can't import `apps/web` — so the web layer implements
 * this interface and injects it into `WorkspaceDoc`. VariableStore reads
 * `activeModes` through the provider, derives statuses via
 * `applySetStatusesFromActiveModes`, and writes them back via
 * `setSetStatuses`.
 *
 * Contract: `subscribe(cb)` fires whenever `activeModes` change (user
 * switches theme). VariableStore re-derives flatContext on every fire.
 */

import type { SetStatus } from '@repo/engine/variables';

export interface VariableUIProvider {
  getActiveModes(): ReadonlyMap<string, string>;
  setActiveMode(collectionId: string, modeId: string | null): void;
  clearAllActiveModes(): void;
  setSetStatuses(statuses: ReadonlyMap<string, SetStatus>): void;
  getSetStatus(setId: string): SetStatus;
  subscribe(cb: () => void): () => void;
}

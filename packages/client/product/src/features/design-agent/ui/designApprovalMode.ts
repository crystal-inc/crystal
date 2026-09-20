import { create } from 'zustand';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';

export type DesignApprovalMode = 'accept' | 'full';
type RunApproval = Readonly<{
  mode: DesignApprovalMode;
  attempted: readonly string[];
}>;

interface DesignApprovalState {
  preferred: DesignApprovalMode;
  runs: Readonly<Record<string, RunApproval>>;
  choose(mode: DesignApprovalMode): void;
  bind(runId: string, mode: DesignApprovalMode): void;
  claim(runId: string, approvalId: string): boolean;
  forget(runId: string): void;
}

// Only the preference survives reload. Restoring an old run never grants it
// permission to commit automatically just because the next-run default is Full.
export const useDesignApprovalMode = create<DesignApprovalState>(
  (set, get) => ({
    preferred:
      editorStorage.get<DesignApprovalMode>(
        EDITOR_STORAGE_KEYS.designApprovalMode,
        'accept',
      ) === 'full'
        ? 'full'
        : 'accept',
    runs: {},
    choose: (preferred) => {
      editorStorage.set(EDITOR_STORAGE_KEYS.designApprovalMode, preferred);
      set({ preferred });
    },
    bind: (runId, mode) => {
      if (get().runs[runId]) return;
      set((state) => ({
        runs: { ...state.runs, [runId]: { mode, attempted: [] } },
      }));
    },
    claim: (runId, approvalId) => {
      const run = get().runs[runId];
      if (run?.mode !== 'full' || run.attempted.includes(approvalId))
        return false;
      set((state) => ({
        runs: {
          ...state.runs,
          [runId]: { ...run, attempted: [...run.attempted, approvalId] },
        },
      }));
      return true;
    },
    forget: (runId) =>
      set((state) => {
        const runs = { ...state.runs };
        delete runs[runId];
        return { runs };
      }),
  }),
);

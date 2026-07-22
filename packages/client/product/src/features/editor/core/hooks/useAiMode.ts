import { useAiModeStore } from '@/features/editor/core/stores/aiMode';

/** Reactive access to AI mode for components (never import the store directly). */
export function useAiMode() {
  const aiActive = useAiModeStore((s) => s.aiActive);
  const toggleAi = useAiModeStore((s) => s.toggleAiActive);
  return { aiActive, toggleAi } as const;
}

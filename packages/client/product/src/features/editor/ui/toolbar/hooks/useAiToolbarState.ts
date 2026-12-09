import { useAiModeStore } from '@/features/editor/core/stores/aiMode';

/** AI mode state used by the stable toolbar and its auxiliary chat surface. */
export function useAiToolbarState() {
  const aiActive = useAiModeStore((s) => s.aiActive);
  const toggleAi = useAiModeStore((s) => s.toggleAiActive);

  return { aiActive, toggleAi } as const;
}

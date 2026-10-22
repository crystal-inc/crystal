import { useProductCapability } from '@/features/product-access/useProductAccess';
import { useAiModeStore } from '@/features/editor/core/stores/aiMode';

/** Reactive access to AI mode for components (never import the store directly). */
export function useAiMode() {
  const aiActive = useAiModeStore((s) => s.aiActive);
  const toggleAi = useAiModeStore((s) => s.toggleAiActive);
  const available = useProductCapability('crystal-ai');
  return {
    aiActive: available && aiActive,
    available,
    toggleAi: () => {
      if (available) toggleAi();
    },
  } as const;
}

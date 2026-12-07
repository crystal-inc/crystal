import { useCustomFramePresetsStore } from '@/features/editor/core/stores/customFramePresets';

/** The user's saved frame presets, in the order they were added. */
export function useCustomFramePresets() {
  return useCustomFramePresetsStore((state) => state.presets);
}

/** Saves and removes the user's frame presets. Both functions keep their identity across renders. */
export function useCustomFramePresetActions() {
  const addPreset = useCustomFramePresetsStore((state) => state.addPreset);
  const removePreset = useCustomFramePresetsStore(
    (state) => state.removePreset,
  );
  return { addPreset, removePreset };
}

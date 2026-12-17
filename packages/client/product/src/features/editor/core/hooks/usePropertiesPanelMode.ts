import {
  usePropertiesPanelModeStore,
  type PropertiesPanelMode,
} from '@/features/editor/core/stores/propertiesPanelMode';

/** The properties panel's Design | Prototype mode (never import the store directly). */
export function usePropertiesPanelMode(): {
  readonly mode: PropertiesPanelMode;
  setMode(mode: PropertiesPanelMode): void;
} {
  const mode = usePropertiesPanelModeStore((state) => state.mode);
  const setMode = usePropertiesPanelModeStore((state) => state.setMode);
  return { mode, setMode };
}

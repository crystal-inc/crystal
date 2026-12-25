import { usePropertiesPanelModeStore } from '@/features/editor/core/stores/propertiesPanelMode';

/**
 * Whether this view is in Prototype mode, and how to enter or leave it. The
 * same state as `usePropertiesPanelMode`, read as an on/off mode rather than
 * as the panel's tab.
 */
export function usePrototypeMode(): {
  readonly active: boolean;
  enter(): void;
  exit(): void;
  toggle(): void;
} {
  const active = usePropertiesPanelModeStore(
    (state) => state.mode === 'prototype',
  );
  const setMode = usePropertiesPanelModeStore((state) => state.setMode);
  const toggle = usePropertiesPanelModeStore((state) => state.toggle);
  return {
    active,
    enter: () => setMode('prototype'),
    exit: () => setMode('design'),
    toggle,
  };
}

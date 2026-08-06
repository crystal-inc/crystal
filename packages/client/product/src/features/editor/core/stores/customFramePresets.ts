import { create } from 'zustand';
import { deepFreeze, generateId } from '@repo/shared';
import type { FramePreset } from '@repo/engine/nodes';
import {
  EDITOR_STORAGE_KEYS,
  editorStorage,
} from '@/features/editor/core/storage/editorStorage';

export interface CustomFramePresetInput {
  name: string;
  width: number;
  height: number;
}

interface CustomFramePresetsStore {
  readonly presets: readonly FramePreset[];
  addPreset(input: CustomFramePresetInput): void;
  removePreset(id: string): void;
}

/**
 * User-defined frame sizes. These are per-user preferences, not document or
 * domain data, so they live here rather than in `@repo/engine`'s catalog and
 * persist through the editor's local storage seam — never into the Yjs doc.
 */
export const useCustomFramePresetsStore = create<CustomFramePresetsStore>(
  (set, get) => ({
    presets: readCustomFramePresets(),

    addPreset: (input) => {
      // The guard belongs here, not only in the UI: this store is exported to
      // the whole package, and `CustomFramePresetInput` cannot express
      // positivity — `0`, `NaN`, `Infinity`, `-100` and `''` are all
      // type-legal. Without it a bad size would be persisted, silently dropped
      // by `readCustomFramePresets` on the next load, and vanish from under the
      // user. Silent rejection, not a throw: Task 7's form validates first and
      // owns the user-facing message.
      const name = input.name.trim();
      if (
        name.length === 0 ||
        !isPositiveFinite(input.width) ||
        !isPositiveFinite(input.height)
      ) {
        return;
      }

      const next = deepFreeze([
        ...get().presets,
        {
          id: generateId(),
          name,
          width: input.width,
          height: input.height,
        },
      ]);
      editorStorage.set(EDITOR_STORAGE_KEYS.customFramePresets, next);
      set({ presets: next });
    },

    removePreset: (id) => {
      const next = deepFreeze(
        get().presets.filter((preset) => preset.id !== id),
      );
      editorStorage.set(EDITOR_STORAGE_KEYS.customFramePresets, next);
      set({ presets: next });
    },
  }),
);

/**
 * Reads the persisted list, dropping any entry that does not describe a usable
 * size. Corrupt storage therefore degrades to fewer presets rather than a
 * crash or a row that renders `NaN`.
 */
export function readCustomFramePresets(): readonly FramePreset[] {
  const stored = editorStorage.get<unknown>(
    EDITOR_STORAGE_KEYS.customFramePresets,
    null,
  );
  if (!Array.isArray(stored)) return deepFreeze([]);

  return deepFreeze(
    stored.filter(isFramePreset).map((preset) => ({
      id: preset.id,
      name: preset.name,
      width: preset.width,
      height: preset.height,
    })),
  );
}

function isFramePreset(value: unknown): value is FramePreset {
  if (value === null || typeof value !== 'object') return false;
  const candidate = value as Partial<FramePreset>;
  return (
    typeof candidate.id === 'string' &&
    candidate.id.length > 0 &&
    typeof candidate.name === 'string' &&
    candidate.name.length > 0 &&
    isPositiveFinite(candidate.width) &&
    isPositiveFinite(candidate.height)
  );
}

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

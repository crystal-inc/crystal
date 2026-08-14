import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import type { EditorSessionStorage } from '@/features/editor/core/storage/editorSessionStorage';
import { createCreationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';

const EMPTY_STORAGE: EditorSessionStorage = {
  read: () => null,
  write: () => undefined,
  remove: () => undefined,
};

it.prop([
  fc.integer({ min: 1, max: 100_000 }),
  fc.integer({ min: 1, max: 100_000 }),
])(
  'roundtrips every canonical frame size through session memory',
  (width, height) => {
    const store = createCreationPropertyMemory(EMPTY_STORAGE);

    expect(store.capture('frame', { width, height })).toBe(
      width !== 100 || height !== 100,
    );
    expect(store.get('frame')).toEqual({ width, height });
  },
);

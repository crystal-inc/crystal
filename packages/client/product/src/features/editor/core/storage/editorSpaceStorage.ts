import {
  decodeStoredEditorSpace,
  encodeStoredEditorSpace,
  type StoredEditorSpace,
} from '@/features/editor/compatibility/editor-space/index';
import { editorStorage, EDITOR_STORAGE_KEYS } from './editorStorage';

export type SavedEditorSpace = StoredEditorSpace;

/** Durable UI organization, scoped to the signed-in owner; canonical documents stay in their store. */
export function createEditorSpaceStorage(ownerId: string) {
  const key = `${EDITOR_STORAGE_KEYS.editorSpace}:${encodeURIComponent(ownerId)}`;
  return {
    read(): SavedEditorSpace | null {
      return decodeStoredEditorSpace(editorStorage.get<unknown>(key, null));
    },
    write(value: SavedEditorSpace): void {
      editorStorage.set(key, encodeStoredEditorSpace(value));
    },
  };
}

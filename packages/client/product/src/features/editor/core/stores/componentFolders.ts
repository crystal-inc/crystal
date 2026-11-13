import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * Folders created in the Components panel that hold no component yet. A
 * folder is otherwise only the path in its components' names, so an empty one
 * has nowhere in the document to live; it is kept here, on this device, until
 * a component is filed in it (from then on the names carry it).
 */
interface ComponentFoldersState {
  /** Empty folder paths, per document id. */
  byDocument: Record<string, readonly string[]>;
  add(documentId: string, path: string): void;
  /** Forget `path` and every folder inside it. */
  remove(documentId: string, path: string): void;
  /** Move `from` and every folder inside it to `to`. */
  rename(documentId: string, from: string, to: string): void;
}

const inside = (folder: string, path: string) =>
  folder === path || folder.startsWith(`${path}/`);

export const useComponentFoldersStore = create<ComponentFoldersState>()(
  persist(
    (set) => {
      const update = (
        documentId: string,
        change: (folders: readonly string[]) => readonly string[],
      ) =>
        set(({ byDocument }) => {
          const next = [...new Set(change(byDocument[documentId] ?? []))];
          const rest = { ...byDocument };
          if (next.length) rest[documentId] = next;
          else delete rest[documentId];
          return { byDocument: rest };
        });
      return {
        byDocument: {},
        add: (documentId, path) =>
          update(documentId, (folders) => [...folders, path]),
        remove: (documentId, path) =>
          update(documentId, (folders) =>
            folders.filter((folder) => !inside(folder, path)),
          ),
        rename: (documentId, from, to) =>
          update(documentId, (folders) =>
            folders.map((folder) =>
              inside(folder, from) ? to + folder.slice(from.length) : folder,
            ),
          ),
      };
    },
    {
      name: 'editor-component-folders',
      partialize: ({ byDocument }) => ({ byDocument }),
    },
  ),
);

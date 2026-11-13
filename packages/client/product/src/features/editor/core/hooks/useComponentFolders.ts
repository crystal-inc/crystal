import { useComponentFoldersStore } from '../stores/componentFolders';

const NONE: readonly string[] = [];

/** The Components panel's empty folders for one document, and their edits. */
export function useComponentFolders(documentId: string) {
  const folders = useComponentFoldersStore(
    (state) => state.byDocument[documentId] ?? NONE,
  );
  const add = useComponentFoldersStore((state) => state.add);
  const remove = useComponentFoldersStore((state) => state.remove);
  const rename = useComponentFoldersStore((state) => state.rename);
  return {
    folders,
    add: (path: string) => add(documentId, path),
    remove: (path: string) => remove(documentId, path),
    rename: (from: string, to: string) => rename(documentId, from, to),
  };
}

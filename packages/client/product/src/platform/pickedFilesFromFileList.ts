import type { PickedFile } from './ClientHost';

export function pickedFilesFromFileList(
  files: FileList | undefined | null,
): readonly PickedFile[] {
  return Array.from(files ?? [], (file) => ({
    name: file.name,
    size: file.size,
    mediaType: file.type,
    toFile: async () => file,
  }));
}

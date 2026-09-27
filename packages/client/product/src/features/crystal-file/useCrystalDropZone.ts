import { useState, type DragEvent } from 'react';

export function isCrystalFileName(name: string): boolean {
  return /\.crystal$/i.test(name);
}

const hasFiles = (event: DragEvent): boolean =>
  Array.from(event.dataTransfer?.types ?? []).includes('Files');

/**
 * Web drag-and-drop for `.crystal` files. Other files are ignored without
 * feedback, and a drag that carries no files never activates the zone.
 */
export function useCrystalDropZone(onFiles: (files: File[]) => void) {
  const [active, setActive] = useState(false);
  const handlers = {
    onDragEnter(event: DragEvent) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setActive(true);
    },
    onDragOver(event: DragEvent) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    },
    onDragLeave(event: DragEvent) {
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
        return;
      }
      setActive(false);
    },
    onDrop(event: DragEvent) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setActive(false);
      const files = Array.from(event.dataTransfer?.files ?? []).filter((file) =>
        isCrystalFileName(file.name),
      );
      if (files.length > 0) onFiles(files);
    },
  };
  return { active, handlers } as const;
}

/**
 * Tracks whether the user is dragging an image (or SVG) file over the canvas.
 * Counts dragenter/dragleave at the depth level so nested-element transitions
 * inside the drop target don't flicker the state.
 *
 * Returns `isDraggingImage` and a `handlers` object ready to spread on the
 * drop target div (`onDragEnter`, `onDragLeave`, `onDrop`).
 */

import { useMemo, useRef, useState, type DragEvent as ReactDragEvent } from 'react';
import { isImageMime, isSvgFile } from '@repo/shared';

interface ImageDragHandlers {
  onDragEnter: (e: ReactDragEvent) => void;
  onDragLeave: () => void;
  onDrop: () => void;
}

export function useImageDragDetection(): {
  isDraggingImage: boolean;
  handlers: ImageDragHandlers;
} {
  const dragDepth = useRef(0);
  const [isDraggingImage, setIsDraggingImage] = useState(false);

  function hasImageFile(e: ReactDragEvent): boolean {
    return Array.from(e.dataTransfer.items).some((i) => {
      if (i.kind !== 'file') return false;
      if (isImageMime(i.type)) return true;
      // Finder drags of `.svg` (and sometimes other images) commonly omit
      // the MIME — fall back to filename via `getAsFile()`, which during
      // dragenter / dragover exposes name + size but not readable contents.
      const file = i.getAsFile();
      return file ? isSvgFile(file) : false;
    });
  }

  // Stable handlers reference — spreading a fresh object onto JSX every
  // render would defeat memoization in consumers that depend on prop
  // identity. State updates flow through setState/useRef, not handler refs.
  const handlers = useMemo<ImageDragHandlers>(() => ({
    onDragEnter(e) {
      if (!hasImageFile(e)) return;
      dragDepth.current += 1;
      setIsDraggingImage(true);
    },
    onDragLeave() {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setIsDraggingImage(false);
    },
    onDrop() {
      dragDepth.current = 0;
      setIsDraggingImage(false);
    },
  }), []);

  return { isDraggingImage, handlers };
}

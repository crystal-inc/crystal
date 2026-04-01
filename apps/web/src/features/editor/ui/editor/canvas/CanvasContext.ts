import { createContext, use } from 'react';

export interface CanvasContextValue {
  state: { isDraggingImage: boolean }
  actions: {}
  meta: {}
}

export const CanvasContext = createContext<CanvasContextValue | null>(null);

/** Returns canvas drag state. Throws outside EditorCanvas. */
export function useCanvasContext(): CanvasContextValue {
  const ctx = use(CanvasContext);
  if (!ctx) throw new Error('Canvas components must be used within <Editor.Canvas>');
  return ctx;
}

import type { CanvasSession } from '../workspace/canvasSession';
import { mainCanvasSession } from '../workspace/currentMainCanvasSession';

const standalone = {};
const pickers = new WeakMap<object, () => void>();

export function registerImagePickerAction(
  open: () => void,
  canvas: CanvasSession | null = null,
): () => void {
  const owner = canvas ?? standalone;
  pickers.set(owner, open);
  return () => {
    if (pickers.get(owner) === open) pickers.delete(owner);
  };
}

export function openImagePicker(canvas?: CanvasSession) {
  const editor = mainCanvasSession.read();
  const target = canvas ?? editor?.space.getFocusedCanvasSession();
  if (target?.binding.isCurrent()) pickers.get(target)?.();
  else if (!target && !editor) pickers.get(standalone)?.();
}

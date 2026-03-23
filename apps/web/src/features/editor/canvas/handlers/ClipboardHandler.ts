import { useSelectionStore } from '@/store/selection';
import { readFileAsDataURL, getImageDimensions } from '@/utils/image';
import { toWorldPoint, buildImageNode } from '../utils/imageNode';
import { insertNode } from '@/features/editor/hierarchy/insertNode';

function getImageFile(items: DataTransferItemList): File | null {
  const item = Array.from(items).find((i) => i.type.startsWith('image/'));
  return item?.getAsFile() ?? null;
}

async function placeImageFile(file: File, worldX: number, worldY: number): Promise<void> {
  const [src, { width: naturalWidth, height: naturalHeight }] = await Promise.all([
    readFileAsDataURL(file),
    getImageDimensions(file),
  ]);
  const node = buildImageNode(src, naturalWidth, naturalHeight, worldX, worldY);
  insertNode(node, worldX, worldY);
  useSelectionStore.getState().select(node.id);
}

export class ClipboardHandler {
  private canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    window.addEventListener('paste', this.onPaste);
    canvas.addEventListener('drop', this.onDrop);
    canvas.addEventListener('dragover', this.onDragOver);
  }

  onPaste = async (e: ClipboardEvent): Promise<void> => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

    const items = e.clipboardData?.items;
    if (!items) return;

    const file = getImageFile(items);
    if (!file) return;

    e.preventDefault();

    const rect = this.canvas.getBoundingClientRect();
    const { x, y } = toWorldPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
      rect.left,
      rect.top,
    );
    await placeImageFile(file, x, y).catch(() => {});
  };

  onDrop = async (e: DragEvent): Promise<void> => {
    e.preventDefault();

    const file = e.dataTransfer?.files[0];
    if (!file?.type.startsWith('image/')) return;

    const rect = this.canvas.getBoundingClientRect();
    const { x, y } = toWorldPoint(e.clientX, e.clientY, rect.left, rect.top);
    await placeImageFile(file, x, y).catch(() => {});
  };

  onDragOver = (e: DragEvent): void => {
    e.preventDefault();
  };

  destroy(): void {
    window.removeEventListener('paste', this.onPaste);
    this.canvas.removeEventListener('drop', this.onDrop);
    this.canvas.removeEventListener('dragover', this.onDragOver);
  }
}

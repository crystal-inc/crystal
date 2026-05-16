import { useCallback } from 'react';
import { usePendingImage, useSelectionActions, useViewport } from '@/features/editor/core/hooks';
import { registerImagePickerInput } from '@/features/editor/core/utils/imagePicker';
import { readFileAsDataURL, getImageDimensions } from '@/shared/utils/image';
import { toWorldPoint, buildImageNode } from './imageNode';
import { insertNodeAtCursor } from '@/features/editor/core/operations/interactive/insertNodeAtCursor';
import { useKeyDown } from '@repo/shared/react';

/** Image placement overlay — shown after selecting an image file. */
/** Image placement workflow — file picker + click-to-place. */
export function EditorImagePlacer() {
  const { pendingImage, setPendingImage } = usePendingImage();
  const { select } = useSelectionActions();
  const viewport = useViewport();

  async function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const [src, { width: naturalWidth, height: naturalHeight }] = await Promise.all([
        readFileAsDataURL(file),
        getImageDimensions(file),
      ]);
      setPendingImage({ src, naturalWidth, naturalHeight });
    } catch {
      // silently ignore
    }
    e.target.value = '';
  }

  async function placeNode(clientX: number, clientY: number) {
    if (!pendingImage) return;
    const { x, y } = toWorldPoint(clientX, clientY, viewport);
    const node = buildImageNode(pendingImage.src, pendingImage.naturalWidth, pendingImage.naturalHeight, x, y, viewport.scale);
    const result = await insertNodeAtCursor({ worldX: x, worldY: y, node });
    if (result.ok) select(result.data!.nodeId);
    setPendingImage(null);
  }

  useKeyDown(useCallback((e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    setPendingImage(null);
  }, [setPendingImage]), !!pendingImage, true);

  return (
    <>
      <input
        ref={registerImagePickerInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={onFileChange}
      />

      {pendingImage && (
        <>
          <div
            className="absolute inset-0 z-40"
            style={{ cursor: 'crosshair' }}
            onClick={(e) => placeNode(e.clientX, e.clientY)}
          />
          <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 pointer-events-none">
            <div
              className="px-3 py-1.5 rounded-lg text-xs text-foreground whitespace-nowrap"
              style={{ background: 'var(--panel-bg)', border: '0.5px solid var(--panel-border)' }}
            >
              Click where you want to place the image · Escape to cancel
            </div>
          </div>
        </>
      )}
    </>
  );
}

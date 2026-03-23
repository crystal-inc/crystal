import { useToolStore } from '@/store/tools';
import { useSelectionStore } from '@/store/selection';
import { registerImagePickerInput } from '@/utils/imagePicker';
import { readFileAsDataURL, getImageDimensions } from '@/utils/image';
import { toWorldPoint, buildImageNode } from '../utils/imageNode';
import { insertNode } from '@/features/editor/hierarchy/insertNode';

export function ImagePlacer() {
  const activeTool = useToolStore((s) => s.activeTool);
  const activeSubTools = useToolStore((s) => s.activeSubTools);
  const pendingImage = useToolStore((s) => s.pendingImage);
  const setPendingImage = useToolStore((s) => s.setPendingImage);
  const setSubTool = useToolStore((s) => s.setSubTool);
  const setTool = useToolStore((s) => s.setTool);

  const isActive = activeTool === 'shapes' && activeSubTools['shapes'] === 'image';

  async function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) {
      deactivate();
      return;
    }
    try {
      const [src, { width: naturalWidth, height: naturalHeight }] = await Promise.all([
        readFileAsDataURL(file),
        getImageDimensions(file),
      ]);
      setPendingImage({ src, naturalWidth, naturalHeight });
    } catch {
      deactivate();
    }
    e.target.value = '';
  }

  function deactivate() {
    setSubTool('shapes', 'rectangle');
    setTool('move');
  }

  function placeNode(clientX: number, clientY: number) {
    if (!pendingImage) return;
    const { x, y } = toWorldPoint(clientX, clientY);
    const node = buildImageNode(pendingImage.src, pendingImage.naturalWidth, pendingImage.naturalHeight, x, y);
    insertNode(node, x, y);
    useSelectionStore.getState().select(node.id);
    deactivate();
  }

  return (
    <>
      <input
        ref={registerImagePickerInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={onFileChange}
      />

      {isActive && pendingImage && (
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

import { useCallback } from 'react';
import { parseSvg } from '@repo/engine/svg-import';
import type { BaseNode } from '@repo/engine/nodes';
import { usePendingDrop, useSelectionActions, useViewport } from '@/features/editor/core/hooks';
import { registerImagePickerInput } from '@/features/editor/core/utils/imagePicker';
import { readFileAsDataURL, getImageDimensions } from '@/shared/utils/image';
import { toWorldPoint, buildImageNode } from './imageNode';
import { insertNodeAtPoint } from '@/features/editor/core/operations/insertNodeAtPoint';
import { useKeyDown } from '@repo/shared/react';

// TODO(svg-import): replace with createInterFontResolver from core/svg/fontResolver after Task 11.
// Temporary stub until Task 11 implements the real font resolver.
const fontResolver: (family: string) => Promise<ArrayBuffer | null> = async () => null;

/** Image / SVG placement workflow — file picker + click-to-place. */
export function EditorImagePlacer() {
  const { pendingDrop, setPendingDrop } = usePendingDrop();
  const { select } = useSelectionActions();
  const viewport = useViewport();

  async function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      if (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) {
        const svgText = await file.text();
        const { tree } = await parseSvg(svgText, { fontResolver });
        setPendingDrop({ kind: 'svg', payload: { tree } });
      } else {
        const [src, { width: naturalWidth, height: naturalHeight }] = await Promise.all([
          readFileAsDataURL(file),
          getImageDimensions(file),
        ]);
        setPendingDrop({ kind: 'image', payload: { src, naturalWidth, naturalHeight } });
      }
    } catch {
      // silently ignore
    }
    e.target.value = '';
  }

  async function placeNode(clientX: number, clientY: number) {
    if (!pendingDrop) return;
    const { x, y } = toWorldPoint(clientX, clientY, viewport);

    let node: BaseNode;
    if (pendingDrop.kind === 'image') {
      const { src, naturalWidth, naturalHeight } = pendingDrop.payload;
      node = buildImageNode(src, naturalWidth, naturalHeight, x, y, viewport.scale);
    } else {
      const tree = pendingDrop.payload.tree;
      node = {
        ...tree,
        components: {
          ...tree.components,
          transform: { ...tree.components.transform, x, y },
        },
      };
      (node as { _children?: unknown })._children = (tree as { _children?: unknown })._children;
    }

    const result = await insertNodeAtPoint({ worldX: x, worldY: y, node });
    if (result.ok) select(result.data!.nodeId);
    setPendingDrop(null);
  }

  useKeyDown(useCallback((e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    setPendingDrop(null);
  }, [setPendingDrop]), !!pendingDrop, true);

  return (
    <>
      <input
        ref={registerImagePickerInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={onFileChange}
      />

      {pendingDrop && (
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
              Click where you want to place · Escape to cancel
            </div>
          </div>
        </>
      )}
    </>
  );
}

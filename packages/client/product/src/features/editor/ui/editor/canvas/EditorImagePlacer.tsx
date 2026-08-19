import { useCallback, useRef, useState } from 'react';
import type { BaseNode } from '@repo/engine/nodes';
import { parseSvg } from '@repo/engine/svg-import';
import { isSvgFile } from '@repo/shared';
import { useKeyDown } from '@repo/shared/react';
import {
  usePendingDrop,
  useSelectionActions,
  useViewport,
} from '@/features/editor/core/hooks';
import { registerImagePickerInput } from '@/features/editor/core/utils/imagePicker';
import { readFileAsDataURL, getImageDimensions } from '@repo/shared';
import { toWorldPoint, buildImageNode } from './imageNode';
import { insertNodeAtPoint } from '@/features/editor/core/operations/insertNodeAtPoint';
import { nodeSceneTarget } from '@repo/engine/scene';

const LOCAL_ESCAPE_OWNER_SELECTOR = [
  'input',
  'textarea',
  'select',
  '[contenteditable]',
  '[role="dialog"]',
  '[role="menu"]',
  '[role="listbox"]',
].join(', ');

/** Image / SVG placement workflow — file picker + click-to-place. */
export function EditorImagePlacer() {
  const { pendingDrop, setPendingDrop } = usePendingDrop();
  const { select } = useSelectionActions();
  const viewport = useViewport();
  const [isPreparing, setIsPreparing] = useState(false);
  const preparationGenerationRef = useRef(0);
  const insertingRef = useRef(false);

  async function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    const generation = ++preparationGenerationRef.current;
    setIsPreparing(true);
    try {
      if (isSvgFile(file)) {
        const svgText = await file.text();
        // TODO(5.8c-svg): standalone SVG import (drag-drop / clipboard) is a
        // click-to-place of ONE transient `_children` tree via
        // `insertNodeAtPoint`, not a page-level bulk import — it does not fit the
        // `SourceImportIR` → `finalizeSourceImport` path (which allocates pages
        // and inserts a validated forest into a fresh/target workspace). Wiring
        // `parseSvg`'s transient-tree output through the IR, with SVG-as-image
        // data-URLs staged as content-addressed assets, is a separate effort
        // across this multi-consumer surface (deferred from 5.8c; figma + web
        // are already staged through the IR).
        const { tree } = await parseSvg(svgText);
        if (generation !== preparationGenerationRef.current) return;
        setPendingDrop({ kind: 'svg', payload: { tree } });
      } else {
        const [src, { width: naturalWidth, height: naturalHeight }] =
          await Promise.all([
            readFileAsDataURL(file),
            getImageDimensions(file),
          ]);
        if (generation !== preparationGenerationRef.current) return;
        setPendingDrop({
          kind: 'image',
          payload: { src, naturalWidth, naturalHeight },
        });
      }
    } catch {
      // silently ignore
    } finally {
      if (generation === preparationGenerationRef.current)
        setIsPreparing(false);
      input.value = '';
    }
  }

  async function placeNode(clientX: number, clientY: number) {
    if (!pendingDrop || insertingRef.current) return;
    const placement = pendingDrop;
    insertingRef.current = true;
    setPendingDrop(null);

    try {
      const { x, y } = toWorldPoint(clientX, clientY, viewport);
      let node: BaseNode;
      if (placement.kind === 'image') {
        const { src, naturalWidth, naturalHeight } = placement.payload;
        node = buildImageNode(
          src,
          naturalWidth,
          naturalHeight,
          x,
          y,
          viewport.scale,
        );
      } else {
        const tree = placement.payload.tree;
        node = {
          ...tree,
          components: {
            ...tree.components,
            transform: { ...tree.components.transform, x, y },
          },
        };
      }

      const result = await insertNodeAtPoint({ worldX: x, worldY: y, node });
      if (result.ok) select(nodeSceneTarget(result.data!.nodeId));
    } catch (error) {
      console.error('[EditorImagePlacer] placement failed', error);
    } finally {
      insertingRef.current = false;
    }
  }

  useKeyDown(
    useCallback(
      (e: KeyboardEvent) => {
        if (e.key !== 'Escape' || isLocalEscapeOwner(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
        preparationGenerationRef.current += 1;
        setIsPreparing(false);
        setPendingDrop(null);
      },
      [setPendingDrop],
    ),
    !!pendingDrop || isPreparing,
    true,
  );

  return (
    <>
      <input
        ref={registerImagePickerInput}
        type='file'
        accept='image/*'
        className='hidden'
        onChange={onFileChange}
      />

      {pendingDrop && (
        <>
          <div
            className='absolute inset-0 z-40'
            style={{ cursor: 'crosshair' }}
            onClick={(e) => placeNode(e.clientX, e.clientY)}
          />
          <div className='fixed bottom-20 left-1/2 -translate-x-1/2 z-50 pointer-events-none'>
            <div
              className='px-3 py-1.5 rounded-md text-section-label text-foreground whitespace-nowrap'
              style={{
                background: 'var(--panel-bg)',
                border: '0.5px solid var(--panel-border)',
              }}
            >
              Click where you want to place · Escape to cancel
            </div>
          </div>
        </>
      )}
    </>
  );
}

function isLocalEscapeOwner(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(LOCAL_ESCAPE_OWNER_SELECTOR) !== null
  );
}

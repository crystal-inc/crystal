import { useCallback, useRef } from 'react';
import type { BaseNode } from '@repo/engine/nodes';
import { parseSvg } from '@repo/engine/svg-import';
import { isSvgFile } from '@repo/shared';
import { useKeyDown, useMountEffect } from '@repo/shared/react';
import { usePendingDrop } from '@/features/editor/core/hooks';
import { useCanvasImagePlacement } from '@/features/editor/core/workspace/useCanvasImagePlacement';
import { registerImagePickerAction } from '@/features/editor/core/utils/imagePicker';
import { readFileAsDataURL, getImageDimensions } from '@repo/shared';
import { toWorldPoint, buildImageNode } from './imageNode';
import { insertNodeAtPoint } from '@/features/editor/core/operations/insertNodeAtPoint';
import { nodeSceneTarget } from '@repo/engine/scene';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';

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
  const { session, viewport, originX, originY, select, context, projection } =
    useCanvasImagePlacement();
  const preparationGenerationRef = useRef(0);
  const pickerOpeningGenerationRef = useRef<number | null>(null);
  const preparingRef = useRef(false);
  const pendingDropRef = useRef(pendingDrop);
  const insertingRef = useRef(false);
  pendingDropRef.current = pendingDrop;

  const prepareFile = useCallback(
    async (file: File, generation: number) => {
      if (isSvgFile(file)) {
        const svgText = await file.text();
        if (generation !== preparationGenerationRef.current) return;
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
        const nextDrop = { kind: 'svg' as const, payload: { tree } };
        pendingDropRef.current = nextDrop;
        setPendingDrop(nextDrop);
        return;
      }

      const [src, { width: naturalWidth, height: naturalHeight }] =
        await Promise.all([readFileAsDataURL(file), getImageDimensions(file)]);
      if (generation !== preparationGenerationRef.current) return;
      const nextDrop = {
        kind: 'image',
        payload: { src, naturalWidth, naturalHeight },
      } as const;
      pendingDropRef.current = nextDrop;
      setPendingDrop(nextDrop);
    },
    [setPendingDrop],
  );

  const chooseImage = useCallback(() => {
    if (pickerOpeningGenerationRef.current !== null) return;
    const generation = ++preparationGenerationRef.current;
    pickerOpeningGenerationRef.current = generation;
    preparingRef.current = true;
    void (async () => {
      try {
        const files = await pickFilesWithFeedback({
          selection: 'single',
          filters: [
            {
              label: 'Images',
              extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif'],
              mediaTypes: ['image/*'],
            },
          ],
        });
        if (pickerOpeningGenerationRef.current === generation)
          pickerOpeningGenerationRef.current = null;
        if (!files || generation !== preparationGenerationRef.current) return;
        const file = await files[0].toFile();
        if (generation !== preparationGenerationRef.current) return;
        await prepareFile(file, generation);
      } catch (error) {
        if (generation === preparationGenerationRef.current) {
          console.error('[EditorImagePlacer] image selection failed', error);
        }
      } finally {
        if (generation === preparationGenerationRef.current) {
          preparingRef.current = false;
        }
        if (pickerOpeningGenerationRef.current === generation)
          pickerOpeningGenerationRef.current = null;
      }
    })();
  }, [prepareFile]);

  useMountEffect(() => {
    if (session?.main === false) return;
    const unregister = registerImagePickerAction(chooseImage);
    return () => {
      preparationGenerationRef.current += 1;
      pickerOpeningGenerationRef.current = null;
      preparingRef.current = false;
      unregister();
    };
  });

  async function placeNode(clientX: number, clientY: number) {
    if (!pendingDrop || insertingRef.current) return;
    const placement = pendingDrop;
    insertingRef.current = true;
    pendingDropRef.current = null;
    setPendingDrop(null);

    try {
      const target = context();
      const { x, y } = toWorldPoint(
        clientX,
        clientY,
        viewport,
        originX,
        originY,
      );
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

      const input = { worldX: x, worldY: y, node };
      const result = target
        ? await insertNodeAtPoint(input, target, projection)
        : await insertNodeAtPoint(input);
      if (result.ok && (!session || session.binding.isCurrent()))
        select(nodeSceneTarget(result.data!.nodeId));
    } catch (error) {
      console.error('[EditorImagePlacer] placement failed', error);
    } finally {
      insertingRef.current = false;
    }
  }

  useKeyDown(
    useCallback(
      (e: KeyboardEvent) => {
        if (
          e.key !== 'Escape' ||
          isLocalEscapeOwner(e.target) ||
          (!pendingDropRef.current && !preparingRef.current)
        )
          return;
        e.preventDefault();
        e.stopPropagation();
        preparationGenerationRef.current += 1;
        preparingRef.current = false;
        pendingDropRef.current = null;
        setPendingDrop(null);
      },
      [setPendingDrop],
    ),
    session?.main ?? true,
    true,
  );

  return (
    <>
      {pendingDrop && (
        <>
          <button
            type='button'
            aria-label='Place image on canvas'
            className='absolute inset-0 z-40 bg-transparent'
            style={{ cursor: 'crosshair' }}
            onClick={(e) => placeNode(e.clientX, e.clientY)}
          />
          {session?.main !== false ? (
            <div className='fixed bottom-20 left-1/2 -translate-x-1/2 z-50 pointer-events-none'>
              <div
                className='px-3 py-1.5 rounded-lg text-section-label text-foreground whitespace-nowrap'
                style={{
                  background: 'var(--panel-bg)',
                  border: '0.5px solid var(--panel-border)',
                }}
              >
                Click where you want to place · Escape to cancel
              </div>
            </div>
          ) : null}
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

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { MIN_DRAG_SCREEN_PX } from '@repo/renderer/config';
import type { BaseNode } from '@repo/engine/nodes';
import { parseSvg } from '@repo/engine/svg-import';
import { useKeyDown, useMountEffect } from '@repo/shared/react';
import { usePendingDrop } from '@/features/editor/core/hooks';
import { useCanvasImagePlacement } from '@/features/editor/core/workspace/useCanvasImagePlacement';
import { mainCanvasSession } from '@/features/editor/core/workspace/currentMainCanvasSession';
import { registerImagePickerAction } from '@/features/editor/core/utils/imagePicker';
import {
  isSvgFile,
  isInputOwnedEvent,
  createInputDismissalClickGuard,
} from '@repo/shared';
import { toWorldPoint, buildImageNode } from '../operations/imageNode';
import { insertNodeAtPoint } from '@/features/editor/core/operations/insertNodeAtPoint';
import { nodeSceneTarget } from '@repo/engine/scene';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { notifyFailure } from '@/shared/notifyFailure';
import { convertImage } from '@/shared/images/convertImage';
import { DOCUMENT_IMAGE_FORMATS } from '@/shared/images/imageConversionRules';
import { imagePickerFilter } from '@/shared/images/imageFileExtensions';
import { convertedImageDataUrl } from '@/features/editor/core/images/imageFileDataUrl';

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
export function useImagePlacementWorkflow() {
  const { pendingDrop, setPendingDrop, finishImagePlacement } =
    usePendingDrop();
  const { session, viewport, originX, originY, select, context, projection } =
    useCanvasImagePlacement();
  const preparationGenerationRef = useRef(0);
  const pickerOpeningGenerationRef = useRef<number | null>(null);
  const preparingRef = useRef(false);
  const pendingDropRef = useRef(pendingDrop);
  const insertingRef = useRef(false);
  const [placementClick] = useState(() =>
    createInputDismissalClickGuard('create-element', MIN_DRAG_SCREEN_PX),
  );
  useLayoutEffect(() => {
    pendingDropRef.current = pendingDrop;
  });

  const prepareFile = useCallback(
    async (file: File, isCurrent: () => boolean) => {
      if (isSvgFile(file)) {
        const svgText = await file.text();
        if (!isCurrent()) return;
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
        if (!isCurrent()) return;
        const nextDrop = { kind: 'svg' as const, payload: { tree } };
        pendingDropRef.current = nextDrop;
        setPendingDrop(nextDrop);
        return;
      }

      const image = await convertImage(file, { keep: DOCUMENT_IMAGE_FORMATS });
      const src = await convertedImageDataUrl(image);
      if (!isCurrent()) return;
      const nextDrop = {
        kind: 'image',
        payload: {
          src,
          naturalWidth: image.width,
          naturalHeight: image.height,
        },
      } as const;
      pendingDropRef.current = nextDrop;
      setPendingDrop(nextDrop);
    },
    [setPendingDrop],
  );

  const chooseImage = useCallback(() => {
    if (
      pickerOpeningGenerationRef.current !== null ||
      session?.state.isEditable() === false
    )
      return;
    const generation = ++preparationGenerationRef.current;
    const tools = useToolStore.getState();
    const page = session?.binding.getPage();
    const isCurrent = () =>
      generation === preparationGenerationRef.current &&
      useToolStore.getState() === tools &&
      (!session ||
        (session.binding.isCurrent() && session.binding.getPage() === page));
    pickerOpeningGenerationRef.current = generation;
    preparingRef.current = true;
    void (async () => {
      try {
        const files = await pickFilesWithFeedback({
          selection: 'single',
          filters: [
            imagePickerFilter(),
          ],
        });
        if (pickerOpeningGenerationRef.current === generation)
          pickerOpeningGenerationRef.current = null;
        if (!files || !isCurrent()) return;
        const file = await files[0].toFile();
        if (!isCurrent()) return;
        await prepareFile(file, isCurrent);
      } catch (error) {
        if (isCurrent()) {
          console.error('[EditorImagePlacer] image selection failed', error);
          notifyFailure(error, 'Could not open this image.');
        }
      } finally {
        if (generation === preparationGenerationRef.current) {
          preparingRef.current = false;
        }
        if (pickerOpeningGenerationRef.current === generation)
          pickerOpeningGenerationRef.current = null;
      }
    })();
  }, [prepareFile, session]);

  useMountEffect(() => {
    const unregister = registerImagePickerAction(chooseImage, session);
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
        ? await insertNodeAtPoint(input, target, projection, 'automatic')
        : await insertNodeAtPoint(input, undefined, undefined, 'automatic');
      if (result.ok && (!session || session.binding.isCurrent()))
        select(nodeSceneTarget(result.data!.nodeId));
    } catch (error) {
      console.error('[EditorImagePlacer] placement failed', error);
    } finally {
      insertingRef.current = false;
      finishImagePlacement();
    }
  }

  useKeyDown(
    useCallback(
      (e: KeyboardEvent) => {
        if (
          e.key !== 'Escape' ||
          isInputOwnedEvent(e) ||
          isLocalEscapeOwner(e.target)
        )
          return;
        const focusedCanvas = mainCanvasSession
          .read()
          ?.space.getFocusedCanvasSession();
        const ownsPlacement = focusedCanvas
          ? focusedCanvas === session
          : session?.main !== false;
        if (
          !preparingRef.current &&
          (!ownsPlacement || !pendingDropRef.current)
        )
          return;
        e.preventDefault();
        e.stopPropagation();
        preparationGenerationRef.current += 1;
        preparingRef.current = false;
        pendingDropRef.current = null;
        setPendingDrop(null);
        finishImagePlacement();
      },
      [session, setPendingDrop, finishImagePlacement],
    ),
    true,
    true,
  );

  return {
    state: { pendingDrop },
    actions: {
      placementPointerDown: placementClick.pointerDown,
      placementPointerMove: placementClick.pointerMove,
      placementPointerCancel: placementClick.pointerCancel,
      placeNodeOnClick: (event: MouseEvent) => {
        if (placementClick.allowsClick(event))
          return placeNode(event.clientX, event.clientY);
      },
    },
  };
}

function isLocalEscapeOwner(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(LOCAL_ESCAPE_OWNER_SELECTOR) !== null
  );
}

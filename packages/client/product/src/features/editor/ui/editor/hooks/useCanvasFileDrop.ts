import {
  useEffect,
  useEffectEvent,
  type DragEvent,
  type RefObject,
} from 'react';
import {
  devTrace,
  imageMimeFromFileName,
  isImageMime,
  isImportableImageFile,
} from '@repo/shared';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import type { CanvasEngineResetPort } from '@/features/editor/core/engine/currentCanvasEngine';
import { getClientHost } from '@/platform';

export function useCanvasFileDrop(
  container: RefObject<HTMLDivElement | null>,
  session: CanvasSession,
  focus: () => void,
) {
  const fileHost = getClientHost().files;

  function drop(
    files: Parameters<NonNullable<CanvasEngineResetPort['dropFiles']>>[0],
    x: number,
    y: number,
  ) {
    const engine = session.getEngine();
    if (!engine?.dropFiles || !session.state.isEditable()) return;
    focus();
    void engine.dropFiles(files, { clientX: x, clientY: y }).catch((error) => {
      if (!session.signal.aborted)
        console.error('[canvas] could not complete the file drop', error);
    });
  }

  const dropNativeFiles = useEffectEvent(drop);

  useEffect(() => {
    if (!fileHost.subscribeLocalFileDrag) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    void fileHost
      .subscribeLocalFileDrag((event) => {
        if (!active || event.type !== 'drop') return;
        const { x, y } = event.position;
        const root = container.current;
        // The main renderer can extend behind panels. Hit the visible canvas,
        // including in split view, and let the chat own drops over its own UI.
        const overCanvas =
          !!root &&
          !root.closest('[inert]') &&
          root.ownerDocument
            .elementFromPoint(x, y)
            ?.closest('[data-canvas-view]') === root;
        devTrace('interaction.canvas-file-drop', () => ({
          viewId: session.descriptor.viewId,
          overCanvas,
        }));
        if (!overCanvas) return;
        dropNativeFiles(
          async () =>
            (await event.pickFiles())
              .filter(
                (file) =>
                  file.kind !== 'directory' &&
                  (isImageMime(file.mediaType) ||
                    imageMimeFromFileName(file.name)),
              )
              .map((file) => () => file.toFile()),
          x,
          y,
        );
      })
      .then(
        (stop) => {
          if (active) unsubscribe = stop;
          else stop();
        },
        () => undefined,
      );
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [container, fileHost, session]);

  return {
    onDragOver(event: DragEvent<HTMLDivElement>) {
      const hasImage = Array.from(event.dataTransfer?.items ?? []).some(
        (item) =>
          item.kind === 'file' &&
          (isImageMime(item.type) ||
            imageMimeFromFileName(item.getAsFile()?.name ?? '')),
      );
      const canDrop = hasImage && session.state.isEditable();
      if (hasImage) {
        event.preventDefault();
        event.dataTransfer.dropEffect = canDrop ? 'copy' : 'none';
      }
    },
    onDropCapture(event: DragEvent<HTMLDivElement>) {
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      const images = files.filter(isImportableImageFile);
      if (images.length)
        drop(
          images.map((file) => async () => file),
          event.clientX,
          event.clientY,
        );
    },
  };
}

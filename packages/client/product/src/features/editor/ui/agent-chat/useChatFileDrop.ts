import {
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type RefObject,
} from 'react';
import { useMountEffect } from '@repo/shared/react';
import { getClientHost, type PickedFile } from '@/platform';
import { pickedFilesFromFileList } from '@/platform/pickedFilesFromFileList';

type ViewportPosition = Readonly<{ x: number; y: number }>;

function carriesFiles(event: DragEvent<HTMLElement>) {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}

export function useChatFileDrop(
  panel: RefObject<HTMLElement | null>,
  enabled: boolean,
  onFiles: (files: readonly PickedFile[], point: ViewportPosition) => void,
) {
  const fileHost = getClientHost().files;
  const [over, setOver] = useState(false);
  const latest = useRef({ enabled, onFiles });
  useLayoutEffect(() => {
    latest.current = { enabled, onFiles };
  }, [enabled, onFiles]);

  useMountEffect(() => {
    if (!fileHost.subscribeLocalFileDrag) return;
    let mounted = true;
    let unsubscribe: (() => void) | undefined;
    void fileHost
      .subscribeLocalFileDrag((event) => {
        if (!mounted) return;
        if (event.type === 'leave') {
          setOver(false);
          return;
        }
        const root = panel.current;
        const { x, y } = event.position;
        const inside = !!root && !root.closest('[inert]') &&
          root.contains(root.ownerDocument.elementFromPoint(x, y));
        if (event.type === 'drop') {
          setOver(false);
          if (!inside || !latest.current.enabled) return;
          void event.pickFiles().then((files) => {
            if (mounted && panel.current === root && !root.closest('[inert]') &&
                latest.current.enabled && files.length) {
              latest.current.onFiles(files, event.position);
            }
          });
        } else {
          setOver(inside);
        }
      })
      .then(
        (stop) => {
          if (mounted) unsubscribe = stop;
          else stop();
        },
        () => undefined,
      );
    return () => {
      mounted = false;
      unsubscribe?.();
    };
  });

  const markOver = (event: DragEvent<HTMLElement>) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = enabled ? 'copy' : 'none';
    setOver(true);
  };
  // Native drops carry filesystem references. The DOM path owns browser file
  // drops, including drops over the composer, so each file is attached once.
  const handlers = fileHost.subscribeLocalFileDrag
    ? {}
    : {
        onDragEnter: markOver,
        onDragOver: markOver,
        onDragLeave(event: DragEvent<HTMLElement>) {
          const next = event.relatedTarget;
          if (next instanceof Node && event.currentTarget.contains(next))
            return;
          setOver(false);
        },
        onDropCapture(event: DragEvent<HTMLElement>) {
          const files = pickedFilesFromFileList(event.dataTransfer?.files);
          if (!files.length && !carriesFiles(event)) return;
          event.preventDefault();
          event.stopPropagation();
          setOver(false);
          if (enabled && files.length) {
            onFiles(files, { x: event.clientX, y: event.clientY });
          }
        },
      };
  return { active: enabled && over, handlers };
}

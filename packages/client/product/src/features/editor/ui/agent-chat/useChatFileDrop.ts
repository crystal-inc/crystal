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

function containsPosition(
  element: HTMLElement | null,
  point: ViewportPosition,
) {
  if (!element) return false;
  const bounds = element.getBoundingClientRect();
  return (
    point.x >= bounds.left &&
    point.x <= bounds.right &&
    point.y >= bounds.top &&
    point.y <= bounds.bottom
  );
}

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
        const inside = containsPosition(panel.current, event.position);
        if (event.type === 'drop') {
          setOver(false);
          if (inside && latest.current.enabled && event.picked?.length) {
            latest.current.onFiles(event.picked, event.position);
          }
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

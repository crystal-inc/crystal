import { createVideoPlayback } from './videoPlayback';
import { VideoControls } from './VideoControls';
import { bindPreviewViewportInput } from './previewViewportInput';
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type MouseEvent,
  type RefObject,
} from 'react';
import { FilePreviewToolbar } from './FilePreviewToolbar';

type Point = Readonly<{ x: number; y: number }>;
const CENTER: Point = { x: 0, y: 0 };
const INITIAL_VIEW = { scale: 1, offset: CENTER };

/** A fitted original; media playback and zoom share one modal and input owner. */
export function MediaViewport({
  src,
  kind,
  posterUrl,
  alt,
  onClose,
  onError,
  initialFocusRef,
}: {
  kind: 'image' | 'video';
  initialFocusRef?: RefObject<HTMLDivElement | null>;
  posterUrl?: string;
  src: string;
  alt: string;
  onClose(): void;
  onError?(): void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const media = useRef<HTMLImageElement | HTMLVideoElement>(null);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const playback = useMemo(
    () => (video ? createVideoPlayback(video) : null),
    [video],
  );
  const bindMedia = useCallback(
    (element: HTMLImageElement | HTMLVideoElement | null) => {
      media.current = element;
      if (element instanceof HTMLVideoElement) setVideo(element);
      if (!element) return;
      return () => {
        if (element instanceof HTMLVideoElement) element.pause();
        media.current = null;
      };
    },
    [],
  );
  const drag = useRef<{
    pointerId: number;
    start: Point;
    offset: Point;
  } | null>(null);
  const moved = useRef(false);
  const [view, setView] = useState(INITIAL_VIEW);
  const fitted = view.scale === 1 && view.offset.x === 0 && view.offset.y === 0;
  const closeFromBackground = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget && !moved.current) onClose();
  };
  const boundOffset = useCallback((offset: Point, scale: number): Point => {
    const limitX = Math.max(
      0,
      ((media.current?.clientWidth ?? 0) * scale -
        (viewport.current?.clientWidth ?? 0)) /
        2,
    );
    const limitY = Math.max(
      0,
      ((media.current?.clientHeight ?? 0) * scale -
        (viewport.current?.clientHeight ?? 0)) /
        2,
    );
    return {
      x: Math.max(-limitX, Math.min(limitX, offset.x)),
      y: Math.max(-limitY, Math.min(limitY, offset.y)),
    };
  }, []);
  const scrollBy = useCallback(
    (x: number, y: number) => {
      setView((current) => {
        const offset = boundOffset(
          { x: current.offset.x - x, y: current.offset.y - y },
          current.scale,
        );
        return offset.x === current.offset.x && offset.y === current.offset.y
          ? current
          : { ...current, offset };
      });
    },
    [boundOffset],
  );
  const zoomBy = useCallback(
    (factor: number, anchor: Point = CENTER) => {
      setView((current) => {
        const scale = Math.max(0.25, Math.min(8, current.scale * factor));
        if (scale === current.scale) return current;
        const ratio = scale / current.scale;
        return {
          scale,
          offset: boundOffset(
            {
              x: anchor.x - (anchor.x - current.offset.x) * ratio,
              y: anchor.y - (anchor.y - current.offset.y) * ratio,
            },
            scale,
          ),
        };
      });
    },
    [boundOffset],
  );
  const fitVideo = useCallback(() => {
    const element = media.current;
    const bounds = viewport.current;
    if (
      !(element instanceof HTMLVideoElement) ||
      !bounds ||
      bounds.clientWidth <= 0 ||
      bounds.clientHeight <= 0 ||
      !element.videoWidth ||
      !element.videoHeight
    )
      return;
    // A poster has its own intrinsic size. Fit to the movie before Play so
    // the first frame and playback occupy exactly the same box.
    const scale = Math.min(
      1,
      bounds.clientWidth / element.videoWidth,
      bounds.clientHeight / element.videoHeight,
    );
    element.style.width = `${element.videoWidth * scale}px`;
    element.style.height = `${element.videoHeight * scale}px`;
  }, []);
  const bindViewport = useCallback(
    (element: HTMLDivElement | null) => {
      viewport.current = element;
      if (initialFocusRef) initialFocusRef.current = element;
      if (!element) return;
      const unbindInput = bindPreviewViewportInput(element, {
        scrollBy,
        zoomBy,
      });
      const observer = new ResizeObserver(() => {
        fitVideo();
        setView((current) => {
          const offset = boundOffset(current.offset, current.scale);
          return offset.x === current.offset.x && offset.y === current.offset.y
            ? current
            : { ...current, offset };
        });
      });
      observer.observe(element);
      if (media.current) observer.observe(media.current);
      return () => {
        observer.disconnect();
        viewport.current = null;
        if (initialFocusRef) initialFocusRef.current = null;
        unbindInput();
      };
    },
    [boundOffset, scrollBy, zoomBy, initialFocusRef, fitVideo],
  );
  const finishDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const mediaClassName = `h-auto max-h-full w-auto max-w-full select-none object-contain ${view.scale > 1 ? 'cursor-grab active:cursor-grabbing' : ''}`;
  const mediaStyle = {
    transform: `translate(${view.offset.x}px, ${view.offset.y}px) scale(${view.scale})`,
  };
  const failMedia = () => {
    onClose();
    onError?.();
  };
  return (
    <div
      data-browser-overlay-content={kind === 'image' ? '' : undefined}
      onClick={closeFromBackground}
      onPointerDownCapture={() => {
        if (!drag.current) moved.current = false;
      }}
      onKeyDown={(event) => {
        if (
          event.altKey ||
          event.metaKey ||
          event.target instanceof HTMLInputElement ||
          event.target instanceof HTMLButtonElement
        )
          return;
        if (event.key === ' ' && !event.ctrlKey && playback) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) void playback.toggle();
          return;
        }
        const pans: Readonly<Record<string, readonly [number, number]>> = {
          ArrowLeft: [-40, 0],
          ArrowRight: [40, 0],
          ArrowUp: [0, -40],
          ArrowDown: [0, 40],
          PageUp: [0, -(viewport.current?.clientHeight ?? 0) * 0.9],
          PageDown: [0, (viewport.current?.clientHeight ?? 0) * 0.9],
        };
        const pan = pans[event.key];
        if (pan && !event.ctrlKey) {
          event.preventDefault();
          event.stopPropagation();
          scrollBy(pan[0], pan[1]);
          return;
        }
        if (!['+', '=', '-', '0'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === '0') setView(INITIAL_VIEW);
        else zoomBy(event.key === '-' ? 1 / 1.25 : 1.25);
      }}
      className='size-full'
    >
      <FilePreviewToolbar
        kind={kind === 'image' ? 'Image' : 'Video'}
        onClose={onClose}
        zoom={{
          zoomIn: () => zoomBy(1.25),
          zoomOut: () => zoomBy(1 / 1.25),
          fitted,
          fit: () => {
            setView(INITIAL_VIEW);
            viewport.current?.focus({ preventScroll: true });
          },
        }}
      />
      <div
        ref={bindViewport}
        data-browser-overlay-clip={kind === 'image' ? '' : undefined}
        role='group'
        aria-label={`${kind === 'image' ? 'Image' : 'Video'} viewport`}
        tabIndex={0}
        onClick={closeFromBackground}
        className={`absolute inset-x-4 top-14 flex touch-none items-center justify-center overflow-hidden outline-none ${kind === 'video' ? 'bottom-20' : 'bottom-4'}`}
        onPointerDown={(event) => {
          if (
            event.button !== 0 ||
            drag.current ||
            event.target !== media.current
          )
            return;
          event.currentTarget.focus({ preventScroll: true });
          if (view.scale <= 1) return;
          event.preventDefault();
          drag.current = {
            pointerId: event.pointerId,
            start: { x: event.clientX, y: event.clientY },
            offset: view.offset,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const current = drag.current;
          if (current?.pointerId !== event.pointerId) return;
          if (
            Math.hypot(
              event.clientX - current.start.x,
              event.clientY - current.start.y,
            ) > 3
          )
            moved.current = true;
          const offset = {
            x: current.offset.x + event.clientX - current.start.x,
            y: current.offset.y + event.clientY - current.start.y,
          };
          setView((view) => ({
            ...view,
            offset: boundOffset(offset, view.scale),
          }));
        }}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
      >
        {kind === 'image' ? (
          <img
            ref={bindMedia}
            data-browser-overlay=''
            src={src}
            alt={alt}
            draggable={false}
            className={mediaClassName}
            style={mediaStyle}
            onError={failMedia}
          />
        ) : (
          <video
            ref={bindMedia}
            onLoadedMetadata={fitVideo}
            onResize={fitVideo}
            onClick={() => {
              if (!moved.current) void playback?.toggle();
            }}
            src={src}
            aria-label={alt}
            draggable={false}
            className={mediaClassName}
            style={mediaStyle}
            onError={failMedia}
            poster={posterUrl}
            // WebKit stops before decoding the paused current frame with metadata only.
            preload='auto'
            playsInline
            disablePictureInPicture
            disableRemotePlayback
          />
        )}
      </div>
      {playback ? <VideoControls playback={playback} /> : null}
    </div>
  );
}

import { ChevronLeft, ChevronRight, X } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import type { ComponentPropsWithoutRef, PointerEvent } from 'react';
import { Rnd } from 'react-rnd';
import {
  EMPTY_PIP_RECT,
  PIP_ASPECT_RATIO,
  PIP_INSET,
  PIP_HANDLE_HEIGHT,
  type PipRect,
  type TuckedPip,
} from './pipGeometry';
import { usePipPointerDrag } from './usePipPointerDrag';
import './pictureInPicture.css';

type Position = Pick<PipRect, 'x' | 'y'>;
type Size = Pick<PipRect, 'width' | 'height'>;

/** The content keeps its DOM and state while its opening changes placement. */
export function PictureInPictureFrame({
  application = EMPTY_PIP_RECT,
  rect,
  floating,
  locked,
  hidden,
  tucked,
  sliding,
  onDragStart,
  onMove,
  onResize,
  onPark,
  onMoveHandle,
  onDropHandle,
  onReveal,
  onClose,
  style,
  children,
  ...attributes
}: Pick<
  ComponentPropsWithoutRef<'div'>,
  'id' | 'className' | 'style' | 'children' | 'role' | 'aria-label'
> & {
  [attribute: `data-${string}`]: string | undefined;
  application?: PipRect;
  rect: PipRect;
  floating: boolean;
  locked: boolean;
  hidden: boolean;
  tucked: TuckedPip | null;
  sliding: boolean;
  onDragStart?(event: PointerEvent<HTMLElement>): false | void;
  onMove(position: Position): void;
  onResize(size: Size, position: Position): void;
  onPark(): void;
  onMoveHandle(centerY: number, pull: number): void;
  onDropHandle(): void;
  onReveal(): void;
  onClose?(): void;
}) {
  const canMove = floating && !locked && !tucked && !sliding;
  const invisible = hidden || (!!tucked && !sliding);
  const absolute = (position: Position) => ({
    x: position.x + application.x,
    y: position.y + application.y,
  });
  const previewDrag = usePipPointerDrag({
    start(event) {
      if (
        !canMove ||
        (event.target instanceof Element &&
          event.target.closest('.picture-in-picture-resize'))
      )
        return null;
      return onDragStart?.(event) === false ? null : rect;
    },
    move: onMove,
    drop: onPark,
  });
  const handleDrag = usePipPointerDrag({
    start: () => (tucked && !sliding ? { x: 0, y: tucked.centerY } : null),
    move({ x, y }, origin) {
      if (!tucked) return;
      const inward = tucked.edge === 'left' ? x : -x;
      const pull =
        inward >= Math.max(16, Math.abs(y - origin.y) / 2) ? inward : 0;
      onMoveHandle(y, pull);
    },
    drop: onDropHandle,
  });
  const Chevron = tucked?.edge === 'left' ? ChevronRight : ChevronLeft;
  return (
    <>
      <Rnd
        {...attributes}
        {...previewDrag}
        data-picture-in-picture-floating={floating || undefined}
        position={{ x: rect.x - application.x, y: rect.y - application.y }}
        size={{ width: rect.width, height: rect.height }}
        bounds='parent'
        disableDragging
        enableResizing={canMove ? { bottomRight: true } : false}
        resizeHandleWrapperClass='picture-in-picture-resize'
        lockAspectRatio={floating ? PIP_ASPECT_RATIO : false}
        minWidth={
          floating
            ? Math.min(180, Math.max(0, application.width - PIP_INSET * 2))
            : 0
        }
        minHeight={0}
        aria-hidden={invisible || undefined}
        inert={invisible || sliding}
        style={{
          ...style,
          visibility: invisible ? 'hidden' : undefined,
          pointerEvents: invisible || sliding ? 'none' : 'auto',
          overflow: 'clip',
          zIndex: floating ? 60 : 0,
          borderRadius: floating ? 12 : undefined,
          boxShadow: floating ? 'var(--app-surface-shadow)' : undefined,
          touchAction: floating ? 'none' : undefined,
        }}
        onResize={(_event, _direction, element, _delta, position) =>
          onResize(
            { width: element.offsetWidth, height: element.offsetHeight },
            absolute(position),
          )
        }
        onResizeStop={() => onPark()}
      >
        {children}
        {floating && !invisible && !locked && !sliding && onClose ? (
          <Tooltip label='Return to tab'>
            <button
              type='button'
              aria-label='Return picture-in-picture to tabs'
              data-browser-overlay=''
              className='picture-in-picture-close absolute right-1.5 top-1.5 z-[51] grid size-6 place-items-center rounded-full bg-app-surface text-foreground shadow-[var(--app-surface-shadow)] hover:bg-app-control-hover'
              onPointerDown={(event) => event.stopPropagation()}
              onClick={onClose}
            >
              <X size={13} aria-hidden='true' />
            </button>
          </Tooltip>
        ) : null}
      </Rnd>
      {tucked ? (
        <button
          {...handleDrag}
          type='button'
          aria-label='Restore picture-in-picture'
          aria-hidden={sliding || undefined}
          tabIndex={sliding ? -1 : undefined}
          data-pip-restore-handle
          data-edge={tucked.edge}
          data-sliding={sliding || undefined}
          className='picture-in-picture-handle absolute z-[60] grid w-6 touch-none select-none cursor-pointer place-items-center bg-app-surface text-foreground-muted hover:bg-app-control-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary'
          style={{
            [tucked.edge]: 0,
            top: Math.max(
              0,
              tucked.centerY - application.y - PIP_HANDLE_HEIGHT / 2,
            ),
            height: PIP_HANDLE_HEIGHT,
            borderRadius:
              tucked.edge === 'left' ? '0 9px 9px 0' : '9px 0 0 9px',
            boxShadow: 'var(--app-surface-shadow)',
          }}
          onClick={onReveal}
        >
          <Chevron aria-hidden='true' size={16} />
        </button>
      ) : null}
    </>
  );
}

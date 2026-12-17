import { Button } from '@repo/ui-kit/buttons/Button';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { X } from '@repo/ui-kit/icons';
import {
  autoUpdate,
  OverlayPortal,
  useOverlay,
  type OverlayAnchor,
  type Placement,
} from '@repo/ui-kit/overlays';
import { useMemo } from 'react';
import { TOUR_COACH_MARK_ATTRIBUTE } from '../core/coachMark';

const ignoreDismiss = () => undefined;
/** Space between the ring and the element it circles. */
const RING_INSET = 3;
/** The card's corner nearest the element is near-square, so the card points at it. */
const POINTING_RADIUS = 2;
const CARD_RADIUS = 12;

/**
 * One step, beside the element it points at. Only its own buttons close it: a press elsewhere,
 * or Escape, leaves it standing. It never takes focus from what the user is doing.
 */
export function TourCoachMark({
  anchor,
  title,
  body,
  placement = 'bottom-start',
  position,
  onNext,
  onSkip,
}: {
  anchor: HTMLElement;
  title: string;
  body: string;
  placement?: Placement;
  position: { readonly index: number; readonly total: number };
  /** Absent on an action step: doing the action moves it on. */
  onNext?: () => void;
  onSkip: () => void;
}) {
  const aligned = withAlignment(placement);
  const centre = useMemo(() => centreLine(anchor, aligned), [anchor, aligned]);
  const { nodeId, setFloating, floatingStyles, getFloatingProps, context } =
    useOverlay({
      open: true,
      onOpenChange: ignoreDismiss,
      anchor: centre,
      trigger: anchor,
      placement: aligned,
      role: 'dialog',
      gap: 10,
      dismiss: { outsidePress: false, escapeKey: false },
      // The element can still be sliding in (a panel opening): the card moves with it.
      followEveryFrame: true,
    });
  const last = position.index + 1 === position.total;
  return (
    <OverlayPortal nodeId={nodeId}>
      <TourRing anchor={anchor} />
      {/* The card is the floating element itself: the overlay's size cap scrolls
          (clips) the floating element, which would cut a wrapper's shadow off. */}
      <FloatingContainer
        elementRef={setFloating}
        {...{ [TOUR_COACH_MARK_ATTRIBUTE]: '' }}
        {...getFloatingProps()}
        aria-label={title}
        radius={CARD_RADIUS}
        style={{
          ...floatingStyles,
          zIndex: 60,
          borderRadius: cardRadius(pointingCorner(context.placement)),
          boxShadow: 'var(--app-raised-shadow)',
        }}
        className='flex w-70 max-w-[calc(100vw-2rem)] flex-col gap-1 p-3 text-[13px] leading-5'
      >
        <header className='flex items-start gap-2'>
          <h2 className='flex-1 pt-0.5 font-medium'>{title}</h2>
          <IconButton
            icon={X}
            ariaLabel='Skip tour'
            size={14}
            variant='compact'
            className='-mt-0.5 -mr-1 h-6 w-6 shrink-0 rounded'
            onClick={onSkip}
          />
        </header>
        <p className='text-foreground-muted'>{body}</p>
        {position.total > 1 || onNext ? (
          <footer className='mt-2 flex min-h-7 items-center justify-between gap-2'>
            <span className='text-foreground-muted tabular-nums'>
              {position.total > 1
                ? `${position.index + 1} of ${position.total}`
                : null}
            </span>
            {onNext ? (
              <Button variant='primary' onClick={onNext}>
                {last ? 'Done' : 'Next'}
              </Button>
            ) : null}
          </footer>
        ) : null}
      </FloatingContainer>
    </OverlayPortal>
  );
}

/** A soft ring round the element the step is about, drawn as the app's focus ring, following it as the layout moves. */
function TourRing({ anchor }: { anchor: HTMLElement }) {
  const bind = (ring: HTMLDivElement | null) => {
    if (!ring) return;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      ring.style.left = `${rect.left - RING_INSET}px`;
      ring.style.top = `${rect.top - RING_INSET}px`;
      ring.style.width = `${rect.width + RING_INSET * 2}px`;
      ring.style.height = `${rect.height + RING_INSET * 2}px`;
      const radius = Number.parseFloat(getComputedStyle(anchor).borderRadius);
      ring.style.borderRadius = `${(Number.isNaN(radius) ? 8 : radius) + RING_INSET}px`;
    };
    return autoUpdate(anchor, ring, place, { animationFrame: true });
  };
  return (
    <div
      ref={bind}
      aria-hidden='true'
      className='pointer-events-none fixed ring-2 ring-foreground/30'
      style={{ zIndex: 59 }}
    />
  );
}

type Corner = 'top-left' | 'top-right' | 'bottom-right' | 'bottom-left';
const CORNERS: readonly Corner[] = [
  'top-left',
  'top-right',
  'bottom-right',
  'bottom-left',
];

/** All four corners in `border-radius` order, the pointing one near-square. */
function cardRadius(pointing: Corner): string {
  return CORNERS.map(
    (corner) => `${corner === pointing ? POINTING_RADIUS : CARD_RADIUS}px`,
  ).join(' ');
}

/** A side alone gets `-start`, so the card has a corner to set on the element's centre. */
function withAlignment(placement: Placement): Placement {
  return placement.includes('-')
    ? placement
    : (`${placement}-start` as Placement);
}

/**
 * The element narrowed to its centre line across the card's side: a card aligned to it
 * puts its start or end corner on the element's middle, not on one of its edges.
 */
function centreLine(anchor: HTMLElement, placement: Placement): OverlayAnchor {
  const vertical =
    placement.startsWith('top') || placement.startsWith('bottom');
  return {
    contextElement: anchor,
    getBoundingClientRect: () => {
      const rect = anchor.getBoundingClientRect();
      return vertical
        ? new DOMRect(rect.left + rect.width / 2, rect.top, 0, rect.height)
        : new DOMRect(rect.left, rect.top + rect.height / 2, rect.width, 0);
    },
  };
}

/** The card's corner on the element's centre: on the side facing it, at the aligned end. */
function pointingCorner(placement: Placement): Corner {
  const [side, alignment] = placement.split('-');
  const start = alignment !== 'end';
  if (side === 'top') return start ? 'bottom-left' : 'bottom-right';
  if (side === 'bottom') return start ? 'top-left' : 'top-right';
  if (side === 'left') return start ? 'top-right' : 'bottom-right';
  return start ? 'top-left' : 'bottom-left';
}

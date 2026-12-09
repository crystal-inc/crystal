import { Button } from '@repo/ui-kit/buttons/Button';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Glass } from '@repo/ui-kit/containers/Glass';
import { X } from '@repo/ui-kit/icons';
import {
  OverlayPortal,
  useOverlay,
  type Placement,
} from '@repo/ui-kit/overlays';
import { TOUR_COACH_MARK_ATTRIBUTE } from '../core/coachMark';

const ignoreDismiss = () => undefined;

/**
 * One step, beside the element it points at. Only its own buttons close it: a press elsewhere,
 * or Escape, leaves it standing. It never takes focus from what the user is doing.
 */
export function TourCoachMark({
  anchor,
  title,
  body,
  placement = 'bottom',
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
  const { nodeId, setFloating, floatingStyles, getFloatingProps } = useOverlay({
    open: true,
    onOpenChange: ignoreDismiss,
    anchor,
    placement,
    role: 'dialog',
    dismiss: { outsidePress: false, escapeKey: false },
  });
  const last = position.index + 1 === position.total;
  return (
    <OverlayPortal nodeId={nodeId}>
      <Glass>
        <div
          ref={setFloating}
          {...{ [TOUR_COACH_MARK_ATTRIBUTE]: '' }}
          className='flex w-[280px] flex-col gap-2 rounded-2xl p-3'
          style={{ ...floatingStyles, zIndex: 60 }}
          {...getFloatingProps()}
          aria-label={title}
        >
          <header className='flex items-start gap-2'>
            <h2 className='flex-1 pt-1.5 text-label font-medium text-foreground'>
              {title}
            </h2>
            <IconButton
              icon={X}
              ariaLabel='Skip tour'
              size={14}
              onClick={onSkip}
            />
          </header>
          <p className='text-label text-foreground-muted'>{body}</p>
          {position.total > 1 || onNext ? (
            <footer className='flex items-center justify-between gap-2'>
              <span className='text-label text-foreground-muted'>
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
        </div>
      </Glass>
    </OverlayPortal>
  );
}

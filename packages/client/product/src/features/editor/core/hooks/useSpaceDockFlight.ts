import { useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';

interface Landing {
  source: HTMLElement;
  destinationId?: string;
  newPane?: boolean;
}

/** Keep the released visual in flight while React commits the real tab. */
export function useSpaceDockFlight() {
  const tabRef = useRef<HTMLDivElement>(null);
  const stop = useRef<(() => void) | null>(null);
  const cancel = () => stop.current?.();
  useMountEffect(() => cancel);

  const land = ({ source, destinationId, newPane }: Landing) => {
    cancel();
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const tab = tabRef.current;
    // A snapped tab already occupies its final slot.
    const visual =
      tab?.animate && !tab.hasAttribute('data-space-tab-snap') ? tab : null;
    if (!visual && !newPane) return;
    const origin = visual?.getBoundingClientRect();
    const ghost = visual?.cloneNode(true) as HTMLElement | undefined;
    if (ghost && origin) {
      ghost.removeAttribute('data-space-tab-lifted');
      ghost.setAttribute('data-space-tab-landing', '');
      ghost.setAttribute('data-browser-animated-overlay', '');
      ghost.setAttribute('aria-hidden', 'true');
      Object.assign(ghost.style, {
        position: 'fixed',
        pointerEvents: 'none',
        zIndex: '60',
        left: `${origin.left}px`,
        top: `${origin.top}px`,
        width: `${origin.width}px`,
        height: `${origin.height}px`,
      });
      document.body.append(ghost);
    }

    let frame = 0;
    let animation: Animation | undefined;
    const finish = () => {
      ghost?.remove();
      if (stop.current === cleanup) stop.current = null;
    };
    const cleanup = () => {
      cancelAnimationFrame(frame);
      animation?.cancel();
      finish();
    };
    stop.current = cleanup;
    // Read after the drop commit, when the new strip can be measured.
    let frames = 0;
    const finishDrop = () => {
      const destination = destinationId
        ? document
            .getElementById(destinationId)
            ?.closest<HTMLElement>('[data-panel-space-tab]')
        : null;
      if (destinationId && !destination && frames++ < 3) {
        frame = requestAnimationFrame(finishDrop);
        return;
      }
      if (newPane) {
        destination
          ?.closest('[data-panel-space-pane]')
          ?.setAttribute('data-space-pane-arriving', '');
      }
      if (!ghost || !origin) {
        finish();
        return;
      }
      const end = (destination ?? source).getBoundingClientRect();
      animation = ghost.animate(
        [
          { transform: 'none', opacity: 1 },
          {
            transform: `translate(${end.left - origin.left}px, ${end.top - origin.top}px)`,
            opacity: 0,
          },
        ],
        { duration: 185, easing: 'cubic-bezier(.2,.85,.2,1)', fill: 'both' },
      );
      void animation.finished.then(finish, finish);
    };
    frame = requestAnimationFrame(finishDrop);
  };
  return { tabRef, land, cancel };
}

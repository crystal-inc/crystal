import {
  getProductTourState,
  getProductTourStepProgress,
  PRODUCT_TOUR_END,
  type ProductTourState,
  type ProductTourStep,
} from './product-tour-progress';

export type ProductTourControls = {
  goToStep: (step: ProductTourStep) => void;
  exit: () => void;
  destroy: () => void;
};

/** Gestures select complete scenes; native scrolling remains a fallback. */
export function connectProductTour(
  preview: HTMLElement,
  onChange: (state: ProductTourState) => void,
): ProductTourControls | undefined {
  const story = preview.closest<HTMLElement>('[data-tour-story]');
  const stage = preview.closest<HTMLElement>('.landing-page');
  const panel = preview.querySelector<HTMLElement>('[data-tour-panel]');
  if (!story || !stage || !panel) return;

  const chrome = Array.from(
    story.querySelectorAll<HTMLElement>('[data-tour-chrome]'),
  );
  let frame = 0;
  let painted = false;
  let entryPending = false;
  let returnAnimation: Animation | undefined;
  let state = getProductTourState(0);
  const storyTop = () => story.getBoundingClientRect().top + window.scrollY;
  story.style.setProperty('--tour-height', `${(PRODUCT_TOUR_END + 1) * 100}vh`);

  const paint = () => {
    window.cancelAnimationFrame(frame);
    frame = 0;
    const next = getProductTourState(
      (window.scrollY - storyTop()) / window.innerHeight,
    );
    const expansion = next.expansion;
    // Native scrolling may enter the tour before a gesture is intercepted.
    // That gesture still owns entry, rather than advancing the first scene.
    if (!state.expansion && next.active) entryPending = true;
    else if (!next.active) entryPending = false;
    // Geometry has two endpoints. CSS runs the complete transition on its own;
    // further scroll events never scrub or restart its progress.
    if (painted) panel.dataset.motionReady = 'true';
    painted = true;
    if (next.step !== state.step || next.expansion !== state.expansion) {
      panel.style.setProperty(
        '--tour-travel',
        next.step < state.step ? '-18px' : '18px',
      );
      panel.dataset.entering = String(
        !state.expansion && Boolean(next.expansion),
      );
    }
    const box = preview.getBoundingClientRect();
    // Subtract the sticky stage's position so the panel can leave naturally
    // after the timeline, without fighting the outgoing page scroll.
    const top = box.top - stage.getBoundingClientRect().top;
    const inset = window.innerWidth <= 640 ? 10 : 20;
    const viewportWidth =
      document.documentElement.clientWidth || window.innerWidth;
    const mobile = window.innerWidth <= 640;
    const tablet = window.innerWidth < 900;
    const mix = (from: number, to: number) => from + (to - from) * expansion;
    panel.style.left = `${(inset - box.left) * expansion}px`;
    panel.style.top = `${(inset - top) * expansion}px`;
    panel.style.width = `${mix(box.width, viewportWidth - inset * 2)}px`;
    panel.style.height = `${mix(box.height, window.innerHeight - inset * 2)}px`;
    panel.style.setProperty(
      '--tour-editor-top',
      `${mix(mobile ? 24 : tablet ? 28 : 34, mobile ? 56 : 17)}%`,
    );
    panel.style.setProperty(
      '--tour-editor-left',
      `${mix(mobile ? 5 : tablet ? 7 : 11.4, mobile ? 8 : 55.5)}%`,
    );
    panel.style.setProperty(
      '--tour-editor-width',
      `${mix(mobile ? 110 : tablet ? 86 : 77.2, mobile ? 145 : 78)}%`,
    );
    story.style.setProperty(
      '--tour-chrome-opacity',
      String(Math.max(0, 1 - expansion * 2)),
    );
    panel.dataset.expanding = String(expansion > 0);
    panel.dataset.outgoing = String(expansion > 0 && !next.active);
    const restScale = Math.min(1, box.width / (viewportWidth - inset * 2));
    panel.style.setProperty('--tour-rest-scale', String(restScale));
    // The collapsed card no longer fills the sticky stage. Reclaim that empty
    // layout space so the following section starts at its visible lower edge.
    story.style.setProperty(
      '--tour-collapse-gap',
      `${window.innerHeight - inset - (window.innerHeight - inset * 2) * restScale}px`,
    );
    chrome.forEach((element) => {
      element.inert = expansion > 0.5;
    });

    if (
      next.step !== state.step ||
      next.active !== state.active ||
      next.expansion !== state.expansion
    )
      onChange(next);
    state = next;
  };

  const schedulePaint = () => {
    if (!frame) frame = window.requestAnimationFrame(paint);
  };
  const jump = (top: number) => {
    const next = getProductTourState((top - storyTop()) / window.innerHeight);
    const returning = !state.active && state.expansion === 1 && next.active;
    const previousBox = returning ? panel.getBoundingClientRect() : undefined;
    returnAnimation?.cancel();
    window.scrollTo({ top, behavior: 'instant' });
    paint();
    if (
      previousBox &&
      !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      const inset = window.innerWidth <= 640 ? 10 : 20;
      const width = document.documentElement.clientWidth || window.innerWidth;
      // Preserve the card's visible position across the scroll jump, then let
      // a timed animation carry it back into the presentation frame.
      returnAnimation = panel.animate?.(
        [
          {
            transform: `translate(${previousBox.left + previousBox.width / 2 - width / 2}px, ${previousBox.top - inset}px) scale(${previousBox.width / (width - inset * 2)})`,
          },
          { transform: 'translate(0, 0) scale(1)' },
        ],
        { duration: 480, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      );
    }
  };
  const goToStep = (step: ProductTourStep) => {
    jump(storyTop() + getProductTourStepProgress(step) * window.innerHeight);
    entryPending = false;
  };
  const exit = (focus = true) => {
    const destination = document.getElementById('after-tour');
    if (!destination) return;
    if (focus) {
      jump(destination.getBoundingClientRect().top + window.scrollY);
      destination.focus({ preventScroll: true });
      return;
    }
    const inset = window.innerWidth <= 640 ? 10 : 20;
    const width = document.documentElement.clientWidth || window.innerWidth;
    const scale = Math.min(
      1,
      preview.getBoundingClientRect().width / (width - inset * 2),
    );
    const visibleTail = Math.min(120, window.innerHeight * 0.12);
    // Move the card mostly above the viewport. Its remaining bottom edge keeps
    // spatial continuity with the collaboration section arriving below it.
    const top =
      storyTop() +
      PRODUCT_TOUR_END * window.innerHeight +
      inset +
      (window.innerHeight - inset * 2) * scale -
      visibleTail;
    window.scrollTo({
      top,
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        ? 'instant'
        : 'smooth',
    });
    paint();
  };
  const isControl = (target: EventTarget | null) =>
    target instanceof Element &&
    Boolean(
      target.closest(
        'input, textarea, select, [contenteditable="true"], [role="slider"]',
      ),
    );
  const canNavigate = (direction: number) => {
    const progress = (window.scrollY - storyTop()) / window.innerHeight;
    return (
      progress >= 0 &&
      (progress < PRODUCT_TOUR_END ||
        (direction < 0 && progress <= PRODUCT_TOUR_END + 0.45))
    );
  };
  const advance = (direction: number) => {
    // Read the actual position so a scrollbar drag or anchor jump never leaves
    // gesture navigation using a stale React render.
    paint();
    if (entryPending && direction > 0) goToStep(0);
    else if (state.active) {
      const step = state.step + direction;
      if (step < 0) jump(storyTop());
      else if (step > 2) exit(false);
      else goToStep(step as ProductTourStep);
    } else if (direction > 0) goToStep(0);
    else if (window.scrollY > storyTop()) goToStep(2);
  };
  let wheelLocked = false;
  let wheelUnlock = 0;
  let lastJump = 0;
  let wheelDelta = 0;
  let wheelPeak = 0;
  let wheelTrough = Infinity;
  let wheelRenewal:
    | {
        direction: number;
        threshold: number;
        count: number;
        distance: number;
        startedAt: number;
        lastAt: number;
      }
    | undefined;
  const readNewSwipe = (delta: number) => {
    const now = Date.now();
    const magnitude = Math.abs(delta);
    const direction = Math.sign(delta);
    if (wheelRenewal) {
      if (
        direction !== wheelRenewal.direction ||
        magnitude < wheelRenewal.threshold ||
        now - wheelRenewal.lastAt > 100
      )
        wheelRenewal = undefined;
      else {
        wheelRenewal.count++;
        wheelRenewal.distance += magnitude;
        wheelRenewal.lastAt = now;
      }
    }
    // Require a decayed tail followed by sustained input, not one late spike.
    // The threshold stays fixed while confirming so gentle swipes can build up.
    if (
      !wheelRenewal &&
      wheelTrough <= wheelPeak * 0.5 &&
      magnitude >= Math.max(6, wheelTrough * 2.5)
    ) {
      wheelRenewal = {
        direction,
        threshold: Math.max(6, magnitude * 0.5),
        count: 1,
        distance: magnitude,
        startedAt: now,
        lastAt: now,
      };
    }
    if (!wheelRenewal) {
      if (magnitude > wheelPeak) wheelPeak = wheelTrough = magnitude;
      else wheelTrough = Math.min(wheelTrough, magnitude);
    }
    return wheelRenewal &&
      wheelRenewal.count >= 3 &&
      wheelRenewal.distance >= 30 &&
      now - wheelRenewal.startedAt >= 24
      ? wheelRenewal
      : undefined;
  };
  const settleWheel = () => {
    window.clearTimeout(wheelUnlock);
    wheelUnlock = window.setTimeout(
      () => {
        wheelLocked = false;
        wheelDelta = 0;
        wheelRenewal = undefined;
      },
      Math.max(240, 550 - (Date.now() - lastJump)),
    );
  };
  const handleWheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.metaKey || isControl(event.target)) return;
    const delta =
      event.deltaY *
      (event.deltaMode === 1
        ? 16
        : event.deltaMode === 2
          ? window.innerHeight
          : 1);
    // Keep diagonal momentum inside the current gesture too. Ignoring its
    // horizontal portion would make a continuing swipe look like a pause.
    if (wheelLocked && (event.deltaX || event.deltaY)) {
      event.preventDefault();
      settleWheel();
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || !delta) {
        wheelRenewal = undefined;
        return;
      }
      const newSwipe = readNewSwipe(delta);
      if (Date.now() - lastJump < 550 || !newSwipe) return;
      wheelLocked = false;
      wheelDelta = newSwipe.distance * Math.sign(delta);
    }
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || !event.deltaY)
      return;
    const direction = Math.sign(event.deltaY);
    if (!canNavigate(direction)) return;
    // Let upward scrolling leave the hero normally.
    if (direction < 0 && window.scrollY <= storyTop()) return;
    event.preventDefault();
    settleWheel();
    wheelDelta =
      Math.sign(wheelDelta) === direction ? wheelDelta + delta : delta;
    if (Math.abs(wheelDelta) < 12) return;
    wheelLocked = true;
    wheelPeak = wheelTrough = Math.abs(delta);
    wheelRenewal = undefined;
    lastJump = Date.now();
    settleWheel();
    advance(direction);
  };
  let touchStart: { x: number; y: number } | undefined;
  let touchHandled = false;
  const handleTouchStart = (event: TouchEvent) => {
    touchHandled = false;
    const touch = event.touches[0];
    touchStart =
      event.touches.length === 1 && touch && !isControl(event.target)
        ? { x: touch.clientX, y: touch.clientY }
        : undefined;
  };
  const handleTouchMove = (event: TouchEvent) => {
    if (!touchStart || event.touches.length !== 1) return;
    if (touchHandled) {
      event.preventDefault();
      return;
    }
    const touch = event.touches[0];
    if (!touch) return;
    const delta = touchStart.y - touch.clientY;
    if (
      Math.abs(delta) < 24 ||
      Math.abs(touchStart.x - touch.clientX) > Math.abs(delta)
    )
      return;
    const direction = Math.sign(delta);
    if (
      !canNavigate(direction) ||
      (direction < 0 && window.scrollY <= storyTop())
    )
      return;
    event.preventDefault();
    touchHandled = true;
    advance(direction);
  };
  const handleKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && state.active) {
      exit();
      return;
    }
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      isControl(event.target)
    )
      return;
    if (
      event.key === ' ' &&
      event.target instanceof Element &&
      event.target.closest('button, a')
    )
      return;
    const direction =
      ['ArrowDown', 'PageDown'].includes(event.key) ||
      (event.key === ' ' && !event.shiftKey)
        ? 1
        : ['ArrowUp', 'PageUp'].includes(event.key) ||
            (event.key === ' ' && event.shiftKey)
          ? -1
          : 0;
    if (
      !direction ||
      !canNavigate(direction) ||
      (direction < 0 && window.scrollY <= storyTop())
    )
      return;
    event.preventDefault();
    if (!event.repeat) advance(direction);
  };
  window.addEventListener('wheel', handleWheel, { passive: false });
  window.addEventListener('touchstart', handleTouchStart, { passive: true });
  window.addEventListener('touchmove', handleTouchMove, { passive: false });
  window.addEventListener('scroll', schedulePaint, { passive: true });
  window.addEventListener('resize', schedulePaint);
  window.addEventListener('keydown', handleKey);
  const observer =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(schedulePaint);
  observer?.observe(preview);
  paint();

  return {
    goToStep,
    exit,
    destroy: () => {
      window.cancelAnimationFrame(frame);
      returnAnimation?.cancel();
      window.removeEventListener('scroll', schedulePaint);
      window.removeEventListener('resize', schedulePaint);
      window.removeEventListener('keydown', handleKey);
      window.clearTimeout(wheelUnlock);
      window.removeEventListener('wheel', handleWheel);
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchmove', handleTouchMove);
      observer?.disconnect();
      chrome.forEach((element) => {
        element.inert = false;
      });
      delete panel.dataset.motionReady;
      delete panel.dataset.entering;
      delete panel.dataset.outgoing;
      panel.style.removeProperty('--tour-rest-scale');
      panel.style.removeProperty('--tour-travel');
      story.style.removeProperty('--tour-height');
      story.style.removeProperty('--tour-collapse-gap');
      story.style.removeProperty('--tour-chrome-opacity');
    },
  };
}

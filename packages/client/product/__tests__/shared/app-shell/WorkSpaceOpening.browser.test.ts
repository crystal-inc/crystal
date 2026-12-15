import '@/styles/index.css';
import { createElement, createRef, useImperativeHandle } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type {
  AnimationPlaybackControls,
  MotionValueAnimation,
} from 'framer-motion';
import { expect, it } from 'vitest';
import { AppShellWorkSpace } from '@/shared/app-shell/components/WorkSpace';
import { useAppShellWorkSpaceController } from '@/shared/app-shell/hooks/useAppShellWorkSpaceController';
import {
  Panel,
  usePanelRevealMotion,
  type PanelRevealMotion,
} from '@/shared/panel';

function mountWorkSpace(initiallyOpen: boolean) {
  const revealRef = createRef<PanelRevealMotion>();
  function Fixture({
    open,
    size,
    immediate,
  }: {
    open: boolean;
    size: number;
    immediate: boolean;
  }) {
    const panel = useAppShellWorkSpaceController();
    const reveal = usePanelRevealMotion(open, size);
    useImperativeHandle(revealRef, () => reveal, [reveal]);
    // eslint-disable-next-line react/no-children-prop -- Provider requires children in its props.
    return createElement(Panel.Provider, {
      ...panel,
      state: { ...panel.state, collapsed: !open, size },
      children: createElement(
        'div',
        {
          style: { display: 'flex', width: 800, height: 400 },
        },
        // eslint-disable-next-line react/no-children-prop -- WorkSpace requires children in its props.
        createElement(AppShellWorkSpace, {
          'aria-label': 'Tokens',
          variant: 'flush',
          reveal,
          immediate,
          children: createElement(
            'div',
            { 'aria-label': 'Panel body' },
            'Tokens body',
          ),
        }),
        createElement('div', {
          'aria-label': 'Canvas',
          style: { flex: 1, minWidth: 0 },
        }),
      ),
    });
  }
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const render = (open: boolean, size = 420, immediate = false) =>
    flushSync(() =>
      root.render(createElement(Fixture, { open, size, immediate })),
    );
  render(initiallyOpen);
  return {
    host,
    render,
    motion: () => revealRef.current!,
    slot: () => host.querySelector('section')!,
    canvas: () => host.querySelector<HTMLElement>('[aria-label="Canvas"]')!,
    body: () => host.querySelector<HTMLElement>('[aria-label="Panel body"]')!,
    cleanup() {
      flushSync(() => root.unmount());
      host.remove();
    },
  };
}

const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

// MotionValue types its animation as the narrow controls a follower offers; the
// reveal's own transition is a full playback animation.
function hasPlaybackControls(
  animation: MotionValueAnimation | undefined,
): animation is MotionValueAnimation & AnimationPlaybackControls {
  return animation !== undefined && 'pause' in animation;
}

async function pauseReveal(reveal: PanelRevealMotion) {
  await expect
    .poll(() => reveal.progress.isAnimating(), { interval: 1 })
    .toBe(true);
  const animation = reveal.progress.animation;
  if (!hasPlaybackControls(animation)) {
    throw new Error('The reveal is not a playback animation.');
  }
  animation.pause();
  // Playback controls are thenable; returning them directly would await the paused animation.
  return { animation };
}

it('shows a work space already open on entry without an entrance animation', () => {
  const fixture = mountWorkSpace(true);
  try {
    expect(fixture.slot().getBoundingClientRect().width).toBe(420);
    expect(fixture.motion().progress.isAnimating()).toBe(false);
    expect(fixture.host.getAnimations({ subtree: true })).toHaveLength(0);
  } finally {
    fixture.cleanup();
  }
});

it('closes immediately when a navigation transition already owns the exit', async () => {
  const fixture = mountWorkSpace(true);
  try {
    fixture.render(false, 420, true);
    await nextFrame();
    expect(fixture.slot().getBoundingClientRect().width).toBe(0);
    expect(fixture.motion().progress.isAnimating()).toBe(false);
    await expect.poll(() => fixture.body()).toBeNull();
  } finally {
    fixture.cleanup();
  }
});

it('reveals without a width jump, reverses from its current position, and resizes directly', async () => {
  const fixture = mountWorkSpace(false);
  try {
    expect(fixture.slot().getBoundingClientRect().width).toBe(0);
    expect(fixture.body()).toBeNull();
    fixture.render(true);
    expect(fixture.slot().getBoundingClientRect().width).toBe(0);

    const { animation: opening } = await pauseReveal(fixture.motion());
    expect(opening.duration).toBeCloseTo(0.1);
    opening.time = 0.04;
    await nextFrame();
    const intermediateWidth = fixture.slot().getBoundingClientRect().width;
    expect(intermediateWidth).toBeGreaterThan(0);
    expect(intermediateWidth).toBeLessThan(420);
    expect(fixture.body().getBoundingClientRect().width).toBe(420);
    expect(
      fixture.canvas().getBoundingClientRect().width + intermediateWidth,
    ).toBeCloseTo(800);

    fixture.render(false);
    expect(fixture.slot().getAttribute('aria-hidden')).toBe('true');
    expect(fixture.slot().inert).toBe(true);
    expect(fixture.slot().getBoundingClientRect().width).toBeCloseTo(
      intermediateWidth,
    );
    const { animation: closing } = await pauseReveal(fixture.motion());
    closing.time = 0.03;
    await nextFrame();
    const closingWidth = fixture.slot().getBoundingClientRect().width;
    expect(closingWidth).toBeLessThan(intermediateWidth);

    fixture.render(true);
    expect(fixture.slot().getBoundingClientRect().width).toBeCloseTo(
      closingWidth,
    );
    const { animation: reopening } = await pauseReveal(fixture.motion());
    reopening.complete();
    await nextFrame();
    expect(fixture.slot().getBoundingClientRect().width).toBe(420);

    fixture.render(true, 520);
    await nextFrame();
    expect(fixture.motion().progress.isAnimating()).toBe(false);
    expect(fixture.slot().getBoundingClientRect().width).toBe(520);
    expect(fixture.canvas().getBoundingClientRect().width).toBe(280);
  } finally {
    fixture.cleanup();
  }
});

import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LandingMotion } from '../../src/components/landing-motion';

type Observed = (
  entries: Array<{ isIntersecting: boolean; target: Element }>,
) => void;

let scrollTo: (target: Element) => void;

function renderCards({
  top,
  reduced = false,
}: {
  top: number;
  reduced?: boolean;
}) {
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    top,
  } as DOMRect);
  const { container } = render(
    <LandingMotion>
      <figure data-product-screen />
      <div className='effect-field' />
    </LandingMotion>,
  );
  return {
    cards: container.querySelector<HTMLElement>('.effect-field')!,
    heroWindow: container.querySelector<HTMLElement>('figure')!,
  };
}

describe('LandingMotion entrances', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: Observed) {
          scrollTo = (target) => callback([{ isIntersecting: true, target }]);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.documentElement.removeAttribute('data-intro-seen');
  });

  it('holds a group below the fold until it is scrolled to', () => {
    const { cards } = renderCards({ top: 5000 });
    expect(cards.dataset.entrance).toBe('waiting');
    scrollTo(cards);
    expect(cards.dataset.entrance).toBe('playing');
  });

  it('starts a group where the eye is, not as it peeks in at the foot', () => {
    let margin: string | undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(_: Observed, options: IntersectionObserverInit) {
          margin = options.rootMargin;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    renderCards({ top: 5000 });
    expect(margin).toBe('0px 0px -22% 0px');
  });

  it('brings in what waits on screen once the page has run out', () => {
    const { cards } = renderCards({ top: 5000 });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      top: window.innerHeight - 40,
    } as DOMRect);
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      value: window.scrollY + window.innerHeight,
    });
    window.dispatchEvent(new Event('scroll'));
    expect(cards.dataset.entrance).toBe('playing');
  });

  it('never hides a group that is already on screen', () => {
    const { cards } = renderCards({ top: 100 });
    expect(cards.dataset.entrance).toBeUndefined();
  });

  it('leaves everything standing under reduced motion', () => {
    const { cards } = renderCards({ top: 5000, reduced: true });
    expect(cards.dataset.entrance).toBeUndefined();
  });

  it('marks the intro seen for this visit only', () => {
    const { heroWindow } = renderCards({ top: 5000 });
    heroWindow.dispatchEvent(new Event('animationend', { bubbles: true }));
    expect(document.documentElement.hasAttribute('data-intro-seen')).toBe(true);
    cleanup();
    expect(document.documentElement.hasAttribute('data-intro-seen')).toBe(
      false,
    );
  });

  it('plays the entrances again when the landing is opened again', () => {
    const { heroWindow } = renderCards({ top: 5000 });
    heroWindow.dispatchEvent(new Event('animationend', { bubbles: true }));
    cleanup();
    const { cards } = renderCards({ top: 5000 });
    expect(cards.dataset.entrance).toBe('waiting');
  });
});

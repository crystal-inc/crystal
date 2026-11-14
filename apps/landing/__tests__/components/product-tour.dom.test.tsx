import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductTour } from '../../src/components/product-tour';

let scrollPosition = 0;
let prefersReducedMotion = false;

function box(
  left: number,
  top: number,
  width: number,
  height: number,
): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  };
}

function scrollToPosition(position: number) {
  act(() => {
    scrollPosition = position;
    fireEvent.scroll(window);
    vi.advanceTimersByTime(20);
  });
}

function renderTour() {
  return render(
    <>
      <div data-tour-story>
        <div className='landing-page'>
          <button data-tour-chrome>Hero action</button>
          <ProductTour />
        </div>
      </div>
      <section id='after-tour' tabIndex={-1}>
        Continue the page
      </section>
    </>,
  );
}

beforeEach(() => {
  scrollPosition = 0;
  prefersReducedMotion = false;
  vi.useFakeTimers();
  vi.stubGlobal('innerHeight', 1000);
  vi.stubGlobal('innerWidth', 1440);
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrollPosition);
  vi.stubGlobal(
    'scrollTo',
    vi.fn((options: ScrollToOptions) => {
      scrollPosition = options.top ?? scrollPosition;
    }),
  );
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return prefersReducedMotion;
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      if (this.hasAttribute('data-tour-story'))
        return box(0, -scrollPosition, 1440, 4000);
      if (this.id === 'after-tour')
        return box(0, 4000 - scrollPosition, 1440, 750);
      const stageTop = -Math.max(0, scrollPosition - 3000);
      if (this.classList.contains('landing-page'))
        return box(0, stageTop, 1440, 1000);
      if (this.hasAttribute('data-hero-visual'))
        return box(150, 600 + stageTop, 1140, 300);
      return box(0, 0, 0, 0);
    },
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('ProductTour', () => {
  it('expands the original preview, navigates three points in both directions, then releases the page', () => {
    const { container } = renderTour();
    expect(
      screen.queryByRole('navigation', { name: 'Product tour' }),
    ).toBeNull();
    const panel = container.querySelector<HTMLElement>('[data-tour-panel]');
    expect(panel?.style.width).toBe('1140px');
    expect(
      parseFloat(
        container
          .querySelector<HTMLElement>('[data-tour-story]')!
          .style.getPropertyValue('--tour-collapse-gap'),
      ),
    ).toBeCloseTo(1000 - 20 - 960 * (1140 / 1400));

    scrollToPosition(300);
    expect(panel?.style.width).toBe('1400px');

    scrollToPosition(120);
    expect(
      screen.getByRole('img', { name: /Design agent creates/ }),
    ).toBeTruthy();
    expect(container.querySelector('.tour-label')).toBeNull();
    expect(container.querySelector('[data-tool-playground]')).toBeNull();
    const navigation = screen.getByRole('navigation', { name: 'Product tour' });
    expect(
      within(navigation)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Agents', 'Autocomplete', 'Integrations']);
    expect(
      within(navigation)
        .getByRole('button', { name: 'Agents' })
        .getAttribute('aria-current'),
    ).toBe('step');
    expect(panel?.style.width).toBe('1400px');
    expect(
      (
        screen.getByRole('button', {
          name: 'Hero action',
          hidden: true,
        }) as HTMLElement
      ).inert,
    ).toBe(true);

    fireEvent.click(
      within(navigation).getByRole('button', { name: 'Integrations' }),
    );
    expect(window.scrollTo).toHaveBeenLastCalledWith({
      top: 2990,
      behavior: 'instant',
    });
    scrollToPosition(2990);
    expect(container.querySelector('.tour-demo')).toBeNull();
    expect(
      screen.getByRole('img', { name: /Figma, Slack, GitHub/ }),
    ).toBeTruthy();
    expect(
      screen.getByRole('heading', {
        name: /Your tools\.\s+One creative space\./,
      }),
    ).toBeTruthy();
    scrollToPosition(1120);
    expect(
      screen.getByRole('img', { name: /Autocomplete previews/ }),
    ).toBeTruthy();
    expect(
      screen.getByRole('heading', {
        name: /Your next move,\s+one Tab away\./,
      }),
    ).toBeTruthy();
    scrollToPosition(120);
    expect(
      screen.getByRole('heading', {
        name: /Explore\. Prototype\.\s+Iterate\. Faster\./,
      }),
    ).toBeTruthy();

    scrollToPosition(3050);
    expect(
      screen.queryByRole('navigation', { name: 'Product tour' }),
    ).toBeNull();
    expect(
      screen.getByRole('heading', {
        name: /Your tools\.\s+One creative space\./,
      }),
    ).toBeTruthy();
    expect(panel?.style.top).toBe('-580px');
    scrollToPosition(0);
    expect(panel?.style.width).toBe('1140px');
    expect(
      (screen.getByRole('button', { name: 'Hero action' }) as HTMLElement)
        .inert,
    ).toBe(false);
  });

  it('skips to the following section using close or Escape and removes subscriptions on unmount', () => {
    const { unmount } = renderTour();
    scrollToPosition(120);
    fireEvent.click(screen.getByRole('button', { name: 'Close product tour' }));
    expect(window.scrollTo).toHaveBeenLastCalledWith({
      top: 4000,
      behavior: 'instant',
    });
    expect(document.activeElement?.id).toBe('after-tour');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
    unmount();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
  });

  it('snaps scenes, scrolls past the last scene with only its bottom edge visible, then releases the page', () => {
    renderTour();
    const wheel = (deltaY: number) => {
      act(() => {
        fireEvent.wheel(window, { deltaY, cancelable: true });
        vi.advanceTimersByTime(20);
      });
    };
    wheel(80);
    expect(
      screen
        .getByRole('button', { name: 'Agents' })
        .getAttribute('aria-current'),
    ).toBe('step');
    wheel(60);
    wheel(40);
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(700));
    wheel(80);
    expect(
      screen
        .getByRole('button', { name: 'Autocomplete' })
        .getAttribute('aria-current'),
    ).toBe('step');
    act(() => vi.advanceTimersByTime(700));
    wheel(80);
    expect(
      screen
        .getByRole('button', { name: 'Integrations' })
        .getAttribute('aria-current'),
    ).toBe('step');
    act(() => vi.advanceTimersByTime(700));
    const nativeExit = new WheelEvent('wheel', {
      deltaY: 80,
      cancelable: true,
    });
    act(() => window.dispatchEvent(nativeExit));
    expect(nativeExit.defaultPrevented).toBe(true);
    const collapsedBottom = 3000 + 20 + 960 * (1140 / 1400);
    expect(collapsedBottom - scrollPosition).toBeCloseTo(120);
    expect(window.scrollTo).toHaveBeenLastCalledWith({
      top: scrollPosition,
      behavior: 'smooth',
    });
    act(() => vi.advanceTimersByTime(700));
    const freeScroll = new WheelEvent('wheel', {
      deltaY: 80,
      cancelable: true,
    });
    window.dispatchEvent(freeScroll);
    expect(freeScroll.defaultPrevented).toBe(false);
    scrollToPosition(4000);
    const nativeReturn = new WheelEvent('wheel', {
      deltaY: -80,
      cancelable: true,
    });
    window.dispatchEvent(nativeReturn);
    expect(nativeReturn.defaultPrevented).toBe(false);
    // Re-enter only once the card is actually visible, not from the next section.
    scrollToPosition(3400);
    wheel(-80);
    expect(
      screen
        .getByRole('button', { name: 'Integrations' })
        .getAttribute('aria-current'),
    ).toBe('step');
    act(() => vi.advanceTimersByTime(700));
    wheel(-80);
    act(() => vi.advanceTimersByTime(700));
    wheel(-80);
    act(() => vi.advanceTimersByTime(700));
    wheel(-80);
    expect(scrollPosition).toBe(0);
    expect(
      screen.queryByRole('navigation', { name: 'Product tour' }),
    ).toBeNull();
    wheel(-40);
    expect(scrollPosition).toBe(0);
  });

  it.each([240, 1240])(
    'keeps the first scene when native scrolling reaches %ipx before the first intercepted wheel event',
    (position) => {
      renderTour();
      // The browser can scroll before the wheel listener takes over the gesture.
      scrollToPosition(position);
      act(() => {
        fireEvent.wheel(window, { deltaY: 180, cancelable: true });
      });
      expect(scrollPosition).toBe(120);
      expect(
        screen
          .getByRole('button', { name: 'Agents' })
          .getAttribute('aria-current'),
      ).toBe('step');
      act(() => vi.advanceTimersByTime(700));
      fireEvent.wheel(window, { deltaY: 80, cancelable: true });
      expect(scrollPosition).toBe(1120);
    },
  );

  it('does not count a sustained accelerating swipe as a second gesture', () => {
    renderTour();
    for (const deltaY of [12, 24, 40, 60, 80, 100, 140, 180, 200]) {
      act(() => {
        fireEvent.wheel(window, { deltaY, cancelable: true });
        vi.advanceTimersByTime(80);
      });
    }
    expect(scrollPosition).toBe(120);
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
  });

  it.each(['Agents', 'Autocomplete', 'Integrations'])(
    'keeps %s selected through irregular momentum, including late spikes',
    (scene) => {
      renderTour();
      const wheel = (deltaY: number) => {
        act(() => {
          fireEvent.wheel(window, { deltaY, cancelable: true });
          vi.advanceTimersByTime(60);
        });
      };
      wheel(80);
      if (scene !== 'Agents') {
        act(() => vi.advanceTimersByTime(700));
        wheel(80);
      }
      if (scene === 'Integrations') {
        act(() => vi.advanceTimersByTime(700));
        wheel(80);
      }
      for (const delta of [
        60, 42, 28, 16, 8, 4, 2, 1, 0.5, 26, 18, 9, -14, 12,
      ]) {
        wheel(delta);
      }
      expect(
        screen
          .getByRole('button', { name: scene })
          .getAttribute('aria-current'),
      ).toBe('step');
    },
  );

  it('keeps diagonal momentum in the same gesture until the whole stream settles', () => {
    renderTour();
    fireEvent.wheel(window, { deltaY: 80, cancelable: true });
    for (let index = 0; index < 12; index++) {
      act(() => {
        vi.advanceTimersByTime(60);
        fireEvent.wheel(window, { deltaX: 30, deltaY: 2, cancelable: true });
      });
    }
    fireEvent.wheel(window, { deltaY: 60, cancelable: true });
    expect(scrollPosition).toBe(120);
  });

  it('accepts sustained new swipes while momentum is still arriving', () => {
    renderTour();
    const wheel = (deltaY: number, elapsed = 16) => {
      act(() => {
        vi.advanceTimersByTime(elapsed);
        fireEvent.wheel(window, { deltaY, cancelable: true });
      });
    };
    const tail = () => {
      for (const delta of [32, 24, 18, 12, 8, 5, 3, 2, 1, 0.5])
        wheel(delta, 60);
    };
    wheel(40);
    tail();
    for (const delta of [40, 32, 24]) wheel(delta);
    expect(scrollPosition).toBe(1120);
    tail();
    for (const delta of [2, 3, 4, 6, 8, 12, 16]) wheel(delta);
    expect(scrollPosition).toBe(2990);
    tail();
    for (const delta of [-40, -32, -24]) wheel(delta);
    expect(scrollPosition).toBe(1120);
  });

  it('accepts new trackpad swipes after momentum settles, in both directions', () => {
    renderTour();
    const wheel = (deltaY: number, elapsed = 60) => {
      act(() => {
        vi.advanceTimersByTime(elapsed);
        fireEvent.wheel(window, { deltaY, deltaX: 1, cancelable: true });
      });
    };
    wheel(40);
    const tail = () => {
      for (const delta of [32, 24, 18, 12, 8, 5, 3, 2, 1, 0.5]) wheel(delta);
    };
    tail();
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(260));
    wheel(40);
    expect(
      screen
        .getByRole('button', { name: 'Autocomplete' })
        .getAttribute('aria-current'),
    ).toBe('step');
    tail();
    expect(window.scrollTo).toHaveBeenCalledTimes(2);
    act(() => vi.advanceTimersByTime(260));
    for (const delta of [2, 3, 4, 6, 8, 12]) wheel(delta, 16);
    expect(
      screen
        .getByRole('button', { name: 'Integrations' })
        .getAttribute('aria-current'),
    ).toBe('step');
    tail();
    act(() => vi.advanceTimersByTime(260));
    wheel(-40);
    expect(
      screen
        .getByRole('button', { name: 'Autocomplete' })
        .getAttribute('aria-current'),
    ).toBe('step');
  });

  it('keeps the outgoing top edge anchored when animating back into the tour', () => {
    const { container, unmount } = renderTour();
    const panel = container.querySelector<HTMLElement>('[data-tour-panel]')!;
    const cancel = vi.fn();
    const animate = vi.fn().mockReturnValue({ cancel });
    panel.animate = animate;
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(
      box(120, -200, 1140, 760),
    );
    scrollToPosition(2990);
    expect(panel.dataset.outgoing).toBe('false');
    scrollToPosition(3400);
    expect(panel.dataset.outgoing).toBe('true');
    expect(
      Number(panel.style.getPropertyValue('--tour-rest-scale')),
    ).toBeLessThan(1);
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect(scrollPosition).toBe(2990);
    expect(panel.dataset.outgoing).toBe('false');
    expect(animate).toHaveBeenCalledWith(
      [
        { transform: `translate(-30px, -220px) scale(${1140 / 1400})` },
        { transform: 'translate(0, 0) scale(1)' },
      ],
      { duration: 480, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
    unmount();
    expect(cancel).toHaveBeenCalled();
  });

  it('supports keyboard and one step per swipe without swallowing ordinary page scroll or zoom', () => {
    const { unmount } = renderTour();
    fireEvent.keyDown(window, { key: 'PageDown' });
    expect(scrollPosition).toBe(120);
    fireEvent.keyDown(window, { key: 'PageDown', repeat: true });
    expect(scrollPosition).toBe(120);
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(scrollPosition).toBe(1120);
    fireEvent.keyDown(window, { key: 'PageUp' });
    expect(scrollPosition).toBe(120);
    fireEvent.touchStart(window, { touches: [{ clientX: 100, clientY: 400 }] });
    fireEvent.touchMove(window, { touches: [{ clientX: 100, clientY: 300 }] });
    expect(scrollPosition).toBe(1120);
    fireEvent.touchMove(window, { touches: [{ clientX: 100, clientY: 200 }] });
    expect(scrollPosition).toBe(1120);
    fireEvent.touchStart(window, { touches: [{ clientX: 100, clientY: 200 }] });
    fireEvent.touchMove(window, { touches: [{ clientX: 100, clientY: 300 }] });
    expect(scrollPosition).toBe(120);
    const zoom = new WheelEvent('wheel', {
      deltaY: 80,
      ctrlKey: true,
      cancelable: true,
    });
    window.dispatchEvent(zoom);
    expect(zoom.defaultPrevented).toBe(false);
    scrollToPosition(4500);
    const normalScroll = new WheelEvent('wheel', {
      deltaY: 80,
      cancelable: true,
    });
    window.dispatchEvent(normalScroll);
    expect(normalScroll.defaultPrevented).toBe(false);
    unmount();
    const afterUnmount = new WheelEvent('wheel', {
      deltaY: -80,
      cancelable: true,
    });
    window.dispatchEvent(afterUnmount);
    expect(afterUnmount.defaultPrevented).toBe(false);
  });

  it('respects reduced motion for the expansion and point navigation', () => {
    prefersReducedMotion = true;
    const { container } = renderTour();
    const panel = container.querySelector<HTMLElement>('[data-tour-panel]');
    scrollToPosition(300);
    expect(panel?.style.width).toBe('1400px');
    scrollToPosition(120);
    expect(panel?.style.width).toBe('1400px');
    fireEvent.click(screen.getByRole('button', { name: 'Autocomplete' }));
    expect(window.scrollTo).toHaveBeenLastCalledWith({
      top: 1120,
      behavior: 'instant',
    });
  });
});

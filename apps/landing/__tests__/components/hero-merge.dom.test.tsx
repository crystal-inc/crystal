import { render, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectHeroMerge } from '../../src/components/hero-merge';
import { HeroPreview } from '../../src/components/hero-preview';

function setup({
  wide = true,
  offsetTop = 2000,
  onSettled,
}: { wide?: boolean; offsetTop?: number; onSettled?: () => void } = {}) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: wide,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  );
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
    frames.push(cb),
  );
  const { container } = render(<HeroPreview locale='en' />);
  // jsdom lays nothing out: the window stands well down the page.
  Object.defineProperty(
    container.querySelector('[data-hero-merge]') as HTMLElement,
    'offsetTop',
    { value: offsetTop },
  );
  const disconnect = connectHeroMerge(container, { onSettled });
  const scrollTo = (y: number) => {
    Object.defineProperty(window, 'scrollY', { configurable: true, value: y });
    window.dispatchEvent(new Event('scroll'));
    frames.splice(0).forEach((cb) => cb(0));
  };
  const get = (selector: string) =>
    container.querySelector(selector) as HTMLElement;
  return {
    disconnect,
    scrollTo,
    preview: get('[data-hero-merge]'),
    windows: get('[data-hero-window]'),
    editor: get('[data-hero-pane="chat"]'),
    terminal: get('[data-hero-pane="mcp"]'),
    heroScene: get('.hero-editor-scene:not(.hero-agent-scene)'),
    turnScenes: [get('.hero-agent-scene'), get('.hero-terminal-scene')],
  };
}

describe('connectHeroMerge', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
  });

  it('plays the agent turn instead of the hero scene once the window holds', () => {
    const { scrollTo, preview, heroScene, turnScenes, disconnect } = setup();
    expect(preview.hasAttribute('data-merge-ready')).toBe(true);
    expect(preview.hasAttribute('data-merged')).toBe(false);
    turnScenes.forEach((scene) =>
      expect(scene.hasAttribute('data-scene-hold')).toBe(true),
    );

    scrollTo(5000);
    expect(preview.style.getPropertyValue('--merge')).toBe('1');
    expect(preview.hasAttribute('data-merged')).toBe(true);
    expect(heroScene.hasAttribute('data-scene-hold')).toBe(true);
    turnScenes.forEach((scene) =>
      expect(scene.hasAttribute('data-scene-hold')).toBe(false),
    );

    scrollTo(0);
    expect(preview.hasAttribute('data-merged')).toBe(false);
    expect(heroScene.hasAttribute('data-scene-hold')).toBe(false);
    disconnect?.();
  });

  it('settles on its way to the middle, by the scroll position alone, the same both ways', () => {
    const { scrollTo, preview, disconnect } = setup();
    const merge = () => Number(preview.style.getPropertyValue('--merge'));
    // jsdom: a 768px screen; the window would hold from 1616px, and settles
    // over the 576px before it.
    expect(preview.style.getPropertyValue('--hero-runway')).toBe('0px');

    scrollTo(1040);
    expect(merge()).toBe(0);
    scrollTo(1328);
    expect(merge()).toBe(0.5);
    scrollTo(1616);
    expect(merge()).toBe(1);

    // Further down, and back to the same place: where it stands is where it
    // is, whichever way it came.
    scrollTo(3000);
    expect(merge()).toBe(1);
    scrollTo(1328);
    expect(merge()).toBe(0.5);
    scrollTo(1040);
    expect(merge()).toBe(0);
    disconnect?.();
  });

  it('holds, where the page starts too close to settle on the way, only while it settles', () => {
    const { scrollTo, preview, disconnect } = setup({ offsetTop: 200 });
    // The window already stands in the middle, and at the top of the page
    // the hero stands as it is for 12% of the screen (92px): it holds
    // through that and the 576px it settles, and not a pixel more.
    const runway = Number.parseFloat(
      preview.style.getPropertyValue('--hero-runway'),
    );
    expect(runway).toBeCloseTo(0.12 * 768 + 576 - 1);
    scrollTo(5000);
    expect(preview.style.getPropertyValue('--merge')).toBe('1');
    disconnect?.();
  });

  it('catches the page where the window settles on the way down, once a pass', () => {
    const onSettled = vi.fn();
    const { scrollTo, disconnect } = setup({ onSettled });
    // jsdom: settled at 1616px.
    scrollTo(1500);
    expect(onSettled).not.toHaveBeenCalled();
    scrollTo(1700);
    expect(onSettled).toHaveBeenCalledTimes(1);

    // Back up through it, and down again without leaving: no second catch.
    scrollTo(1400);
    scrollTo(1800);
    expect(onSettled).toHaveBeenCalledTimes(1);

    // Back above where it starts to settle, the next pass is caught again.
    scrollTo(900);
    scrollTo(1620);
    expect(onSettled).toHaveBeenCalledTimes(2);
    disconnect?.();
  });

  it('drives the canvas from the picked mode, once merged', async () => {
    const user = userEvent.setup();
    const { scrollTo, windows, editor, turnScenes, disconnect } = setup();
    const chat = within(windows.parentElement!).getByRole('button', {
      name: 'Build in chat',
    });
    const mcp = within(windows.parentElement!).getByRole('button', {
      name: 'MCP',
    });

    // Not yet merged: the switch is not there to use.
    await user.click(mcp);
    expect(windows.dataset.heroMode).toBe('chat');

    scrollTo(5000);
    await user.click(mcp);
    expect(windows.dataset.heroMode).toBe('mcp');
    expect(mcp.getAttribute('aria-pressed')).toBe('true');
    expect(chat.getAttribute('aria-pressed')).toBe('false');
    turnScenes.forEach((scene) =>
      expect(scene.dataset.sceneSegment).toBe('mcp'),
    );

    // The window behind, clicked, comes to the front.
    await user.click(editor);
    expect(windows.dataset.heroMode).toBe('chat');
    expect(chat.getAttribute('aria-pressed')).toBe('true');
    turnScenes.forEach((scene) =>
      expect(scene.dataset.sceneSegment).toBe('chat'),
    );
    disconnect?.();
  });

  it('keeps the switch out of reach until it is shown', () => {
    const { scrollTo, windows, disconnect } = setup();
    const head = windows.parentElement!.querySelector(
      '[data-hero-head]',
    ) as HTMLElement;
    expect(head.inert).toBe(true);
    scrollTo(5000);
    expect(head.inert).toBe(false);
    scrollTo(0);
    expect(head.inert).toBe(true);
    disconnect?.();
  });

  it('leaves the hero as it stands on its own once let go', () => {
    const { scrollTo, preview, disconnect } = setup();
    scrollTo(5000);
    disconnect?.();
    expect(preview.hasAttribute('data-merge-ready')).toBe(false);
    expect(preview.hasAttribute('data-merged')).toBe(false);
    expect(preview.hasAttribute('data-merge-head')).toBe(false);
    expect(preview.style.getPropertyValue('--merge')).toBe('');
    expect(preview.style.getPropertyValue('--hero-runway')).toBe('');
  });

  it('leaves a narrow screen the hero scene alone', () => {
    const { scrollTo, preview, heroScene, disconnect } = setup({ wide: false });
    scrollTo(5000);
    expect(preview.hasAttribute('data-merge-ready')).toBe(false);
    expect(preview.hasAttribute('data-merged')).toBe(false);
    expect(heroScene.hasAttribute('data-scene-hold')).toBe(false);
    disconnect?.();
  });
});

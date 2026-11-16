import { afterEach, expect, it, vi } from 'vitest';
import { animateCodeModeSwap } from '@/features/editor/core/code-mode/animateCodeModeSwap';
import { createCodeModePresentation } from '@/features/editor/core/code-mode/codeModePresentation';

const bounds = {
  application: { x: 0, y: 0, width: 1200, height: 800 },
  preview: { x: 400, y: 60, width: 780, height: 720 },
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('settles synchronously without a frame loop when reduced motion is requested', () => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: true })),
  );
  const frames = vi.spyOn(window, 'requestAnimationFrame');
  const owner = createCodeModePresentation(animateCodeModeSwap, undefined, {
    ...createCodeModePresentation().capture(),
    mainScreen: 'app',
  });
  owner.setBounds(bounds);
  owner.setMode('code');
  owner.swapScreens();
  expect(owner.getCanvasRect()).toBe(bounds.preview);
  expect(owner.isSwitching()).toBe(false);
  expect(frames).not.toHaveBeenCalled();
});

it('runs the real motion clock to completion and leaves no active transition', async () => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false })),
  );
  const owner = createCodeModePresentation(animateCodeModeSwap, undefined, {
    ...createCodeModePresentation().capture(),
    mainScreen: 'app',
  });
  owner.setBounds(bounds);
  owner.setMode('code');
  const pip = owner.getCanvasRect();
  try {
    owner.swapScreens();
    expect(owner.isSwitching()).toBe(true);
    await vi.waitFor(() => expect(owner.isSwitching()).toBe(false));
    expect(owner.getCanvasRect()).toBe(bounds.preview);
    expect(owner.getOpeningRect('app')).toBe(pip);
  } finally {
    owner.finishTransition();
  }
});

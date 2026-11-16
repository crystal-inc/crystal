import { expect, it, vi } from 'vitest';
import { createCodeModePresentation } from '@/features/editor/core/code-mode/codeModePresentation';
import { connectPipCutout } from '@/features/editor/core/code-mode/usePipCutoutRef';

it('keeps native canvas visible above chrome while expanding from an application corner', () => {
  let advance = (_progress: number) => {};
  const owner = createCodeModePresentation(
    (update) => {
      advance = update;
      return () => {};
    },
    undefined,
    {
      ...createCodeModePresentation().capture(),
      mainScreen: 'app',
    },
  );
  owner.setBounds({
    application: { x: 0, y: 0, width: 1200, height: 800 },
    preview: { x: 400, y: 60, width: 780, height: 720 },
  });
  owner.setMode('code');
  owner.move({ x: 12, y: 12 });
  owner.park();
  const chrome = document.createElement('div');
  const box = vi
    .spyOn(chrome, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 0, 1200, 800));
  const disconnect = connectPipCutout(chrome, owner);
  try {
    const initial = chrome.style.clipPath;
    expect(initial).not.toBe('');
    owner.swapScreens();
    expect(chrome.style.clipPath).toBe(initial);
    advance(0.5);
    expect(chrome.style.clipPath).not.toBe('');
    expect(chrome.style.clipPath).not.toBe(initial);
    advance(1);
    expect(chrome.style.clipPath).toBe('');
    owner.swapScreens();
    expect(chrome.style.clipPath).not.toBe('');
    owner.setMode('design');
    expect(chrome.style.clipPath).toBe('');
  } finally {
    disconnect();
    box.mockRestore();
  }
});

it('closes the native canvas cutout while the PiP is tucked', () => {
  const owner = createCodeModePresentation(undefined, undefined, {
    ...createCodeModePresentation().capture(),
    mainScreen: 'app',
  });
  owner.setBounds({
    application: { x: 0, y: 0, width: 1200, height: 800 },
    preview: { x: 400, y: 60, width: 780, height: 720 },
  });
  owner.setMode('code');
  const chrome = document.createElement('div');
  chrome.getBoundingClientRect = () => new DOMRect(0, 0, 1200, 800);
  const disconnect = connectPipCutout(chrome, owner);
  try {
    expect(chrome.style.clipPath).not.toBe('');
    owner.park('left');
    expect(chrome.style.clipPath).toBe('');
    owner.revealPip();
    expect(chrome.style.clipPath).not.toBe('');
  } finally {
    disconnect();
  }
});

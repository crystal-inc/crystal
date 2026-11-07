import '@/styles/index.css';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { AppShellWorkSpace } from '@/shared/app-shell/components/WorkSpace';
import { useAppShellWorkSpaceController } from '@/shared/app-shell/hooks/useAppShellWorkSpaceController';
import { Panel } from '@/shared/panel';

it('reveals the chat from the left while reserving its full width at once', () => {
  function Fixture({ open }: { open: boolean }) {
    const panel = useAppShellWorkSpaceController();
    // eslint-disable-next-line react/no-children-prop -- Panel.Provider requires children in its props.
    return createElement(Panel.Provider, {
      ...panel,
      state: { ...panel.state, collapsed: !open },
      // eslint-disable-next-line react/no-children-prop -- AppShellWorkSpace requires children in its props.
      children: createElement(AppShellWorkSpace, {
        'aria-label': 'AI chat',
        variant: 'flush',
        revealFromLeft: true,
        children: 'Chat body',
      }),
    });
  }

  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    flushSync(() => root.render(createElement(Fixture, { open: false })));
    expect(host.querySelector('section')).toBeNull();

    flushSync(() => root.render(createElement(Fixture, { open: true })));
    const slot = host.querySelector('section')!;
    const clip = slot.querySelector('[data-app-shell-work-space-clip]')!;
    const [opening] = clip.getAnimations();
    expect(opening).toBeDefined();
    opening!.pause();
    opening!.currentTime = 0;
    expect(getComputedStyle(clip).clipPath).toBe('inset(0px 100% 0px 0px)');
    const width = slot.getBoundingClientRect().width;
    expect(width).toBeGreaterThan(0);

    opening!.finish();
    expect(getComputedStyle(clip).clipPath).toBe('none');
    expect(slot.getBoundingClientRect().width).toBe(width);
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
});

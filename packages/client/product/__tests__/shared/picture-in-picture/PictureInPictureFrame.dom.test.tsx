import { useSyncExternalStore } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createCodeModePresentation } from '@/features/editor/core/code-mode/codeModePresentation';
import { PictureInPictureFrame } from '@/shared/picture-in-picture/PictureInPictureFrame';

beforeEach(() => {
  // react-rnd measures its transformed position to recover the parent's origin.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      const translate = this.style.transform.match(
        /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/,
      );
      return new DOMRect(
        Number(translate?.[1] ?? 0),
        Number(translate?.[2] ?? 0),
        Number.parseFloat(this.style.width) || 1200,
        Number.parseFloat(this.style.height) || 800,
      );
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each(['left', 'right'] as const)(
  'shows the PiP during an inward pull from the %s handle before release',
  async (edge) => {
    const owner = createCodeModePresentation();
    const application = { x: 0, y: 0, width: 1200, height: 800 };
    owner.setBounds({
      application,
      preview: { x: 400, y: 60, width: 780, height: 720 },
    });
    owner.setMode('code');
    owner.move({ x: edge === 'left' ? 12 : 888, y: 170 });
    owner.park(edge);
    function Fixture() {
      const rect = useSyncExternalStore(owner.subscribe, owner.getCanvasRect);
      const tucked = useSyncExternalStore(owner.subscribe, owner.getTucked);
      return (
        <div style={{ position: 'relative', width: 1200, height: 800 }}>
          <PictureInPictureFrame
            role='region'
            aria-label='Preview'
            application={application}
            rect={rect}
            floating
            locked={false}
            hidden={false}
            tucked={tucked}
            sliding={owner.isPipSliding()}
            onMove={owner.move}
            onResize={owner.resize}
            onPark={owner.park}
            onMoveHandle={owner.movePipHandle}
            onDropHandle={owner.dropPipHandle}
            onReveal={owner.revealPip}
          >
            Preview content
          </PictureInPictureFrame>
        </div>
      );
    }
    render(<Fixture />);
    const user = userEvent.setup();
    const handle = screen.getByRole('button', {
      name: 'Restore picture-in-picture',
    });
    const preview = screen.getByRole('region', { hidden: true });
    const startX = edge === 'left' ? 10 : 1190;
    const direction = edge === 'left' ? 1 : -1;
    expect(getComputedStyle(preview).visibility).toBe('hidden');
    await user.pointer({
      target: handle,
      keys: '[MouseLeft>]',
      coords: { clientX: startX, clientY: 270 },
    });
    await user.pointer({
      coords: { clientX: startX + direction * 15, clientY: 270 },
    });
    expect(getComputedStyle(preview).visibility).toBe('hidden');
    await user.pointer({
      coords: { clientX: startX + direction * 16, clientY: 270 },
    });
    expect(screen.getByRole('region', { name: 'Preview' })).toBe(preview);
    expect(getComputedStyle(preview).visibility).toBe('visible');
    expect(owner.isCanvasTucked()).toBe(false);
    expect(handle.isConnected).toBe(true);
    expect(handle.getAttribute('data-sliding')).toBe('true');
    expect(handle.getAttribute('aria-hidden')).toBe('true');
    expect(preview.style.transform).toBe(
      `translate(${edge === 'left' ? -284 : 1184}px,170px)`,
    );
    await user.pointer({
      coords: { clientX: startX + direction * 90, clientY: 300 },
    });
    expect(preview.style.transform).toBe(
      `translate(${edge === 'left' ? -210 : 1110}px,200px)`,
    );
    await user.pointer({ keys: '[/MouseLeft]' });
    expect(owner.getTucked()).toBeNull();
    expect(getComputedStyle(preview).visibility).toBe('visible');
    expect(handle.isConnected).toBe(false);
  },
);

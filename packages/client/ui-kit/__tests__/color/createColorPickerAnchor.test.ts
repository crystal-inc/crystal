import { describe, expect, it, vi } from 'vitest';
import { createColorPickerAnchor } from '../../src/color/createColorPickerAnchor';

describe('createColorPickerAnchor', () => {
  it('reads current trigger Y and inspector-left X on every measurement', () => {
    let triggerRect = new DOMRect(700, 240, 18, 18);
    let panelRect = new DOMRect(590, 84, 264, 700);
    const trigger = document.createElement('button');
    const panel = document.createElement('aside');
    vi.spyOn(trigger, 'getBoundingClientRect').mockImplementation(
      () => triggerRect,
    );
    vi.spyOn(panel, 'getBoundingClientRect').mockImplementation(
      () => panelRect,
    );

    const anchor = createColorPickerAnchor(trigger, panel);
    // A sidecar boundary means a VIRTUAL anchor, not the trigger element —
    // narrowing here is what lets the `contextElement` read below typecheck.
    if (anchor instanceof HTMLElement)
      throw new Error('expected a virtual anchor');
    expect(anchor.getBoundingClientRect()).toMatchObject({ x: 590, y: 240 });

    triggerRect = new DOMRect(720, 310, 18, 18);
    panelRect = new DOMRect(570, 84, 284, 700);
    expect(anchor.getBoundingClientRect()).toMatchObject({ x: 570, y: 310 });
    expect(anchor.contextElement).toBe(trigger);
  });

  it('uses the trigger directly without a sidecar boundary', () => {
    const trigger = document.createElement('button');

    expect(createColorPickerAnchor(trigger, null)).toBe(trigger);
  });
});

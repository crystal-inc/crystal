import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { GradientPaint, GradientTransform, Paint } from '@repo/paint';
import { ColorPickerPopover } from '../../src/color/ColorPickerPopover';

afterEach(cleanup);

/** Three custom stops, distinct colors + positions, so drift is obvious. */
const THREE_STOPS = [
  { id: 'red', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
  { id: 'green', position: 0.4, color: { r: 0, g: 1, b: 0, a: 1 } },
  { id: 'blue', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
];

const noop = () => {};

describe('<ColorPickerPopover> single type selector preserves stops', () => {
  it('switching linear → radial via the tab keeps the user\'s stops', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const linear: GradientPaint = {
      type: 'linear-gradient',
      stops: THREE_STOPS,
      angle: 45,
    };

    render(
      <ColorPickerPopover
        paint={linear}
        opacity={1}
        onChange={onChange}
        onClose={noop}
        anchorRect={new DOMRect(0, 0, 0, 0)}
      />,
    );

    // The popover's SegmentedControl is the ONLY type selector — a single
    // "Radial" button (GradientPanel no longer renders a duplicate row).
    expect(screen.getAllByRole('button', { name: 'Radial' })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Radial' }));

    expect(onChange).toHaveBeenCalled();
    const [nextPaint] = onChange.mock.calls.at(-1)! as [Paint, number];
    expect(nextPaint.type).toBe('radial-gradient');
    // Regression trap: the 3 custom stops survive the subtype switch intact.
    expect((nextPaint as GradientPaint).stops).toEqual(THREE_STOPS);
  });

  it('switching FROM solid synthesizes default stops (no stops to preserve)', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const solid: Paint = { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } };

    render(
      <ColorPickerPopover
        paint={solid}
        opacity={1}
        onChange={onChange}
        onClose={noop}
        anchorRect={new DOMRect(0, 0, 0, 0)}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Linear' }));

    const [nextPaint] = onChange.mock.calls.at(-1)! as [Paint, number];
    expect(nextPaint.type).toBe('linear-gradient');
    // Coming from a solid there are no stops to carry — a default 2-stop
    // gradient is synthesized from the representative color.
    expect((nextPaint as GradientPaint).stops).toHaveLength(2);
  });
});

describe('<ColorPickerPopover> preserves the gradient transform across a kind switch', () => {
  /** 90° rotation about the normalized centre (0.5, 0.5). */
  const ROT_90: GradientTransform = [0, -1, 1, 1, 0, 0];

  it('carries the rotation transform when switching radial → diamond (both Rotate-driven)', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const radial: GradientPaint = {
      type: 'radial-gradient',
      stops: THREE_STOPS,
      center: { x: 0.5, y: 0.5 },
      radius: { x: 0.5, y: 0.5 },
      transform: ROT_90,
    };

    render(
      <ColorPickerPopover
        paint={radial}
        opacity={1}
        onChange={onChange}
        onClose={noop}
        anchorRect={new DOMRect(0, 0, 0, 0)}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Diamond' }));

    const [nextPaint] = onChange.mock.calls.at(-1)! as [Paint, number];
    expect(nextPaint.type).toBe('diamond-gradient');
    // Regression trap: the rotation survives the kind switch (previously dropped).
    expect((nextPaint as GradientPaint).transform).toEqual(ROT_90);
    expect((nextPaint as GradientPaint).stops).toEqual(THREE_STOPS);
  });

  it('does NOT carry the transform onto an angle-driven kind (radial → linear)', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const radial: GradientPaint = {
      type: 'radial-gradient',
      stops: THREE_STOPS,
      center: { x: 0.5, y: 0.5 },
      radius: { x: 0.5, y: 0.5 },
      transform: ROT_90,
    };

    render(
      <ColorPickerPopover
        paint={radial}
        opacity={1}
        onChange={onChange}
        onClose={noop}
        anchorRect={new DOMRect(0, 0, 0, 0)}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Linear' }));

    const [nextPaint] = onChange.mock.calls.at(-1)! as [Paint, number];
    expect(nextPaint.type).toBe('linear-gradient');
    // Linear rotates via its own `angle` field and exposes no Rotate control; a
    // carried affine would be an invisible, uneditable rotation there.
    expect((nextPaint as GradientPaint).transform).toBeUndefined();
  });
});

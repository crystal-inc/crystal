import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { GradientPaint } from '@repo/paint';
import { GradientPanel, rotationToGradientTransform } from '../../src/color/GradientPanel';

afterEach(cleanup);

const STOPS = [
  { id: 'red', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
  { id: 'blue', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
];

/** Stateful harness so the controlled Rotate input tracks the edited paint. */
function Harness({ initial, onPaint }: { initial: GradientPaint; onPaint: (p: GradientPaint) => void }) {
  const [paint, setPaint] = useState(initial);
  return (
    <GradientPanel
      paint={paint}
      onChange={(p) => {
        setPaint(p);
        onPaint(p);
      }}
    />
  );
}

describe('<GradientPanel> rotation control → 2×3 transform', () => {
  it('setting a rotation adds the expected transform, leaving stops unchanged', async () => {
    const user = userEvent.setup();
    let latest: GradientPaint | null = null;
    const initial: GradientPaint = {
      type: 'radial-gradient',
      stops: STOPS,
      center: { x: 0.5, y: 0.5 },
      radius: { x: 0.5, y: 0.5 },
    };
    render(<Harness initial={initial} onPaint={(p) => (latest = p)} />);

    const input = screen.getByLabelText('Rotate');
    await user.clear(input);
    await user.type(input, '90');

    expect(latest).not.toBeNull();
    // Wiring: the input's numeric value becomes the paint's rotation transform.
    expect(latest!.transform).toEqual(rotationToGradientTransform(90));
    // Stops (and the gradient identity) are untouched by a rotation edit.
    expect(latest!.stops).toEqual(STOPS);
    expect(latest!.type).toBe('radial-gradient');
  });

  it('rotation 0 clears the transform back to axis-aligned', async () => {
    const user = userEvent.setup();
    let latest: GradientPaint | null = null;
    const initial: GradientPaint = {
      type: 'radial-gradient',
      stops: STOPS,
      center: { x: 0.5, y: 0.5 },
      radius: { x: 0.5, y: 0.5 },
      transform: rotationToGradientTransform(45),
    };
    render(<Harness initial={initial} onPaint={(p) => (latest = p)} />);

    const input = screen.getByLabelText('Rotate');
    await user.clear(input);
    await user.type(input, '0');

    expect(latest).not.toBeNull();
    expect(latest!.transform).toBeUndefined();
  });
});

describe('<GradientPanel> single rotation control per kind', () => {
  const noop = () => {};

  it('linear renders ONLY its native Angle — no redundant Rotate', () => {
    const linear: GradientPaint = { type: 'linear-gradient', stops: STOPS, angle: 0 };
    render(<GradientPanel paint={linear} onChange={noop} />);

    expect(screen.getByLabelText('Angle')).toBeTruthy();
    expect(screen.queryByLabelText('Rotate')).toBeNull();
  });

  it('angular renders ONLY its native Angle — no redundant Rotate', () => {
    const angular: GradientPaint = {
      type: 'angular-gradient',
      stops: STOPS,
      center: { x: 0.5, y: 0.5 },
      angle: 0,
    };
    render(<GradientPanel paint={angular} onChange={noop} />);

    expect(screen.getByLabelText('Angle')).toBeTruthy();
    expect(screen.queryByLabelText('Rotate')).toBeNull();
  });

  it('radial renders Rotate (its sole rotation control) and no Angle', () => {
    const radial: GradientPaint = {
      type: 'radial-gradient',
      stops: STOPS,
      center: { x: 0.5, y: 0.5 },
      radius: { x: 0.5, y: 0.5 },
    };
    render(<GradientPanel paint={radial} onChange={noop} />);

    expect(screen.getByLabelText('Rotate')).toBeTruthy();
    expect(screen.queryByLabelText('Angle')).toBeNull();
  });

  it('diamond renders Rotate (its sole rotation control) and no Angle', () => {
    const diamond: GradientPaint = {
      type: 'diamond-gradient',
      stops: STOPS,
      center: { x: 0.5, y: 0.5 },
      radius: { x: 0.5, y: 0.5 },
    };
    render(<GradientPanel paint={diamond} onChange={noop} />);

    expect(screen.getByLabelText('Rotate')).toBeTruthy();
    expect(screen.queryByLabelText('Angle')).toBeNull();
  });
});

describe('<GradientPanel> stable stop identity', () => {
  it('keeps the captured stop identity when its position crosses another stop', () => {
    let latest: GradientPaint = { type: 'linear-gradient', stops: STOPS, angle: 0 };
    const view = render(
      <Harness initial={latest} onPaint={(paint) => { latest = paint; }} />,
    );
    const bar = view.container.querySelector('[data-testid="gradient-stop-bar"]') as HTMLElement;
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 100,
      height: 24,
    } as DOMRect);
    const redBefore = view.container.querySelector('[data-gradient-stop-id="red"]') as HTMLElement;
    redBefore.setPointerCapture = vi.fn();
    redBefore.hasPointerCapture = vi.fn(() => true);
    redBefore.releasePointerCapture = vi.fn();

    fireEvent.pointerDown(redBefore, { pointerId: 7, clientX: 0 });
    fireEvent.pointerMove(redBefore, { pointerId: 7, clientX: 90 });
    fireEvent.pointerUp(redBefore, { pointerId: 7, clientX: 90 });

    expect(latest.stops.find((stop) => stop.id === 'red')?.position).toBe(0.9);
    expect(view.container.querySelector('[data-gradient-stop-id="red"]')).toBe(redBefore);
  });

  it('a stop drag click does not bubble into adding another stop', () => {
    let latest: GradientPaint = { type: 'linear-gradient', stops: STOPS, angle: 0 };
    const view = render(
      <Harness initial={latest} onPaint={(paint) => { latest = paint; }} />,
    );
    const red = view.container.querySelector('[data-gradient-stop-id="red"]') as HTMLElement;
    red.setPointerCapture = vi.fn();
    red.hasPointerCapture = vi.fn(() => true);
    red.releasePointerCapture = vi.fn();

    fireEvent.pointerDown(red, { pointerId: 5 });
    fireEvent.pointerUp(red, { pointerId: 5 });
    fireEvent.click(red);

    expect(latest.stops).toHaveLength(2);
  });
});

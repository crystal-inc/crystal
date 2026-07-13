import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { GradientPaint } from '@repo/paint';
import { GradientPanel, rotationToGradientTransform } from '../../src/color/GradientPanel';

afterEach(cleanup);

const STOPS = [
  { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
  { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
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

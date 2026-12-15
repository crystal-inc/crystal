import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { GradientPaint, RGBA } from '@repo/paint';
import {
  GradientPanel,
  rotationToGradientTransform,
} from '../../src/color/GradientPanel';
import type { ColorPickerCapabilities } from '../../src/color/types';

afterEach(cleanup);

const STOPS = [
  { id: 'red', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
  { id: 'blue', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
];

const GRADIENT_CAPABILITIES = {
  paintTypes: [
    'linear-gradient',
    'radial-gradient',
    'angular-gradient',
    'diamond-gradient',
  ],
  solidOpacity: 'paint-opacity',
  documentColors: true,
  advanced: false,
  placement: 'anchor',
} satisfies ColorPickerCapabilities;

const noopTypeChange = () => {};

/** Stateful harness so the controlled Rotate input tracks the edited paint. */
function Harness({
  initial,
  documentColors,
  onPaint,
  onSelectedStopChange,
}: {
  initial: GradientPaint;
  documentColors?: readonly RGBA[];
  onPaint: (p: GradientPaint) => void;
  onSelectedStopChange?: (stopId: string) => void;
}) {
  const [paint, setPaint] = useState(initial);
  const [selectedStopId, setSelectedStopId] = useState(initial.stops[0]?.id);
  return (
    <GradientPanel
      paint={paint}
      selectedStopId={selectedStopId}
      capabilities={GRADIENT_CAPABILITIES}
      documentColors={documentColors}
      onTypeChange={noopTypeChange}
      onChange={(p) => {
        setPaint(p);
        onPaint(p);
      }}
      onSelectedStopChange={(id) => {
        setSelectedStopId(id);
        onSelectedStopChange?.(id);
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

describe('<GradientPanel> Angle field in CSS degrees', () => {
  const linear = (angle: number): GradientPaint => ({
    type: 'linear-gradient',
    stops: STOPS,
    angle,
  });

  function renderAngle(initial: GradientPaint) {
    let latest: GradientPaint = initial;
    render(<Harness initial={initial} onPaint={(p) => (latest = p)} />);
    const input = screen.getByLabelText('Angle') as HTMLInputElement;
    return { input, latest: () => latest as GradientPaint & { angle: number } };
  }

  async function typeAngle(input: HTMLInputElement, text: string) {
    const user = userEvent.setup();
    await user.clear(input);
    await user.type(input, text);
  }

  it('shows 180 for a top-to-bottom linear gradient (model 90)', () => {
    const { input } = renderAngle(linear(90));
    expect(input.value).toBe('180');
  });

  it('draws the stop bar left to right whatever the angle', () => {
    renderAngle(linear(90));
    expect(screen.getByTestId('gradient-stop-bar').style.background).toMatch(
      /^linear-gradient\(90deg, /,
    );
  });

  it('stores model 0 (left to right) when 90 is typed', async () => {
    const { input, latest } = renderAngle(linear(90));
    await typeAngle(input, '90');
    expect(latest().angle).toBe(0);
    expect(Number(input.value)).toBe(90);
  });

  it.each([
    ['0', 270, 0],
    ['359', 269, 359],
    ['360', 270, 0],
    ['450', 0, 90],
  ])('typing %s stores model %d and shows %d', async (typed, model, shown) => {
    const { input, latest } = renderAngle(linear(90));
    await typeAngle(input, typed);
    expect(latest().angle).toBe(model);
    expect(Number(input.value)).toBe(shown);
  });

  it('shows and stores an angular gradient’s angle unshifted, as conic from', async () => {
    const { input, latest } = renderAngle({
      type: 'angular-gradient',
      stops: STOPS,
      center: { x: 0.5, y: 0.5 },
      angle: 45,
    });
    expect(input.value).toBe('45');
    await typeAngle(input, '90');
    expect(latest().angle).toBe(90);
  });
});

it('shows only the native angle or sole rotation control for each gradient kind', () => {
  const noop = () => {};
  const panel = (paint: GradientPaint) => (
    <GradientPanel
      paint={paint}
      selectedStopId='red'
      onSelectedStopChange={noop}
      capabilities={GRADIENT_CAPABILITIES}
      onTypeChange={noopTypeChange}
      onChange={noop}
    />
  );
  const center = { x: 0.5, y: 0.5 };
  const radius = { x: 0.5, y: 0.5 };
  const { rerender } = render(
    panel({ type: 'linear-gradient', stops: STOPS, angle: 0 }),
  );
  expect(screen.getByLabelText('Angle')).toBeTruthy();
  expect(screen.queryByLabelText('Rotate')).toBeNull();

  // Alternating native-angle and radial inputs mounts each control cold while
  // retaining the surrounding panel (stop bar, swatches and paint type select).
  const variants = [
    [
      { type: 'radial-gradient', stops: STOPS, center, radius },
      'Rotate',
      'Angle',
    ],
    [
      { type: 'angular-gradient', stops: STOPS, center, angle: 0 },
      'Angle',
      'Rotate',
    ],
    [
      { type: 'diamond-gradient', stops: STOPS, center, radius },
      'Rotate',
      'Angle',
    ],
  ] as const satisfies readonly (readonly [GradientPaint, string, string])[];
  for (const [paint, present, absent] of variants) {
    rerender(panel(paint));
    expect(screen.getByLabelText(present), paint.type).toBeTruthy();
    expect(screen.queryByLabelText(absent), paint.type).toBeNull();
  }
});

describe('<GradientPanel> stable stop identity', () => {
  it('moves the selected stop with standard slider keys', async () => {
    const user = userEvent.setup();
    let latest: GradientPaint = {
      type: 'linear-gradient',
      stops: STOPS,
      angle: 0,
    };
    render(
      <Harness
        initial={latest}
        onPaint={(paint) => {
          latest = paint;
        }}
      />,
    );

    const stop = screen.getByRole('slider', { name: 'Gradient stop 1' });
    stop.focus();
    await user.keyboard('{ArrowRight}');

    expect(stop.tabIndex).toBe(0);
    expect(latest.stops.find(({ id }) => id === 'red')?.position).toBe(0.01);
  });

  it('adds a midpoint stop from the keyboard', async () => {
    const user = userEvent.setup();
    let latest: GradientPaint = {
      type: 'linear-gradient',
      stops: STOPS,
      angle: 0,
    };
    render(
      <Harness
        initial={latest}
        onPaint={(paint) => {
          latest = paint;
        }}
      />,
    );

    const addStop = screen.getByRole('button', { name: 'Add gradient stop' });
    addStop.focus();
    await user.keyboard('{Enter}');

    expect(latest.stops).toHaveLength(3);
    expect(latest.stops.some(({ position }) => position === 0.5)).toBe(true);
  });

  it('changes only the chosen stop when a document color is selected', async () => {
    const user = userEvent.setup();
    const chosen: RGBA = { r: 0.2, g: 0.8, b: 0.4, a: 0.35 };
    let latest: GradientPaint = {
      type: 'linear-gradient',
      stops: STOPS,
      angle: 0,
    };
    const view = render(
      <Harness
        initial={latest}
        documentColors={[chosen]}
        onPaint={(paint) => {
          latest = paint;
        }}
      />,
    );
    const blue = view.container.querySelector(
      '[data-gradient-stop-id="blue"]',
    ) as HTMLElement;
    blue.setPointerCapture = vi.fn();
    blue.hasPointerCapture = vi.fn(() => true);
    blue.releasePointerCapture = vi.fn();

    fireEvent.pointerDown(blue, { pointerId: 11 });
    fireEvent.pointerUp(blue, { pointerId: 11 });
    await user.click(screen.getByRole('button', { name: 'Use #33CC66' }));

    expect(latest.stops.find((stop) => stop.id === 'blue')?.color).toEqual(
      chosen,
    );
    expect(latest.stops.find((stop) => stop.id === 'red')?.color).toEqual(
      STOPS[0]!.color,
    );
  });

  it('reports and preserves the chosen stop identity when positions cross', async () => {
    const user = userEvent.setup();
    const chosen: RGBA = { r: 0.6, g: 0.2, b: 0.8, a: 1 };
    let latest: GradientPaint = {
      type: 'linear-gradient',
      stops: [
        { ...STOPS[0]!, position: 0.25 },
        { ...STOPS[1]!, position: 0.75 },
      ],
      angle: 0,
    };
    const onSelectedStopChange = vi.fn();
    const view = render(
      <Harness
        initial={latest}
        documentColors={[chosen]}
        onPaint={(paint) => {
          latest = paint;
        }}
        onSelectedStopChange={onSelectedStopChange}
      />,
    );
    const bar = view.container.querySelector(
      '[data-testid="gradient-stop-bar"]',
    ) as HTMLElement;
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 100,
      height: 28,
    } as DOMRect);
    const blue = view.container.querySelector(
      '[data-gradient-stop-id="blue"]',
    ) as HTMLElement;
    blue.setPointerCapture = vi.fn();
    blue.hasPointerCapture = vi.fn(() => true);
    blue.releasePointerCapture = vi.fn();

    fireEvent.pointerDown(blue, { pointerId: 12, clientX: 75 });
    fireEvent.pointerMove(blue, { pointerId: 12, clientX: 10 });
    fireEvent.pointerUp(blue, { pointerId: 12, clientX: 10 });
    await user.click(screen.getByRole('button', { name: 'Use #9933CC' }));

    expect(onSelectedStopChange).toHaveBeenLastCalledWith('blue');
    expect(latest.stops.map((stop) => stop.id)).toEqual(['blue', 'red']);
    expect(latest.stops.find((stop) => stop.id === 'blue')?.color).toEqual(
      chosen,
    );
    expect(latest.stops.find((stop) => stop.id === 'red')?.color).toEqual(
      STOPS[0]!.color,
    );
  });

  it('keeps the captured stop identity when its position crosses another stop', () => {
    let latest: GradientPaint = {
      type: 'linear-gradient',
      stops: STOPS,
      angle: 0,
    };
    const view = render(
      <Harness
        initial={latest}
        onPaint={(paint) => {
          latest = paint;
        }}
      />,
    );
    const bar = view.container.querySelector(
      '[data-testid="gradient-stop-bar"]',
    ) as HTMLElement;
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 100,
      height: 24,
    } as DOMRect);
    const redBefore = view.container.querySelector(
      '[data-gradient-stop-id="red"]',
    ) as HTMLElement;
    redBefore.setPointerCapture = vi.fn();
    redBefore.hasPointerCapture = vi.fn(() => true);
    redBefore.releasePointerCapture = vi.fn();

    fireEvent.pointerDown(redBefore, { pointerId: 7, clientX: 0 });
    fireEvent.pointerMove(redBefore, { pointerId: 7, clientX: 90 });
    fireEvent.pointerUp(redBefore, { pointerId: 7, clientX: 90 });

    expect(latest.stops.find((stop) => stop.id === 'red')?.position).toBe(0.9);
    expect(view.container.querySelector('[data-gradient-stop-id="red"]')).toBe(
      redBefore,
    );
  });

  it('a stop drag click does not bubble into adding another stop', () => {
    let latest: GradientPaint = {
      type: 'linear-gradient',
      stops: STOPS,
      angle: 0,
    };
    const view = render(
      <Harness
        initial={latest}
        onPaint={(paint) => {
          latest = paint;
        }}
      />,
    );
    const red = view.container.querySelector(
      '[data-gradient-stop-id="red"]',
    ) as HTMLElement;
    red.setPointerCapture = vi.fn();
    red.hasPointerCapture = vi.fn(() => true);
    red.releasePointerCapture = vi.fn();

    fireEvent.pointerDown(red, { pointerId: 5 });
    fireEvent.pointerUp(red, { pointerId: 5 });
    fireEvent.click(red);

    expect(latest.stops).toHaveLength(2);
  });
});

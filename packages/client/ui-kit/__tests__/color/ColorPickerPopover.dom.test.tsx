import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  act,
  render,
  screen,
  cleanup,
  fireEvent,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type {
  GradientPaint,
  GradientTransform,
  ImagePaint,
  Paint,
  RGBA,
} from '@repo/paint';
import { ColorPickerPopover } from '../../src/color/ColorPickerPopover';
import type { ColorPickerCapabilities } from '../../src/color/types';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

/** Three custom stops, distinct colors + positions, so drift is obvious. */
const THREE_STOPS = [
  { id: 'red', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
  { id: 'green', position: 0.4, color: { r: 0, g: 1, b: 0, a: 1 } },
  { id: 'blue', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
];

const noop = () => {};

const SURFACE = {
  width: 264,
  radius: 10,
  gap: 8,
  viewportPadding: 12,
};

const FULL_CAPABILITIES: ColorPickerCapabilities = {
  paintTypes: [
    'solid',
    'linear-gradient',
    'radial-gradient',
    'angular-gradient',
    'diamond-gradient',
    'image',
  ],
  solidOpacity: 'paint-opacity',
  documentColors: true,
  advanced: true,
  placement: 'inspector-sidecar',
};

const SOLID_CAPABILITIES: ColorPickerCapabilities = {
  paintTypes: ['solid'],
  solidOpacity: 'paint-opacity',
  documentColors: false,
  advanced: false,
  placement: 'anchor',
};

function createAnchor(): HTMLButtonElement {
  const anchor = document.createElement('button');
  anchor.type = 'button';
  document.body.appendChild(anchor);
  return anchor;
}

async function choosePaintType(label: string): Promise<void> {
  const user = userEvent.setup();
  if (label === 'Solid') {
    await user.click(screen.getByRole('button', { name: 'Solid' }));
    return;
  }
  if (screen.queryByRole('combobox', { name: 'Gradient type' }) === null) {
    await user.click(screen.getByRole('button', { name: 'Gradient' }));
  }
  await user.click(screen.getByRole('combobox', { name: 'Gradient type' }));
  await user.click(screen.getByRole('option', { name: label }));
}

function pointer(
  type: string,
  pointerId: number,
  clientX: number,
): PointerEvent {
  return new PointerEvent(type, { bubbles: true, pointerId, clientX });
}

function editOpacity(value: number): void {
  const slider = screen.getByRole('slider', { name: 'Opacity' });
  slider.getBoundingClientRect = () => new DOMRect(0, 0, 100, 12);
  fireEvent(slider, pointer('pointerdown', 1, value * 100));
  fireEvent(slider, pointer('pointerup', 1, value * 100));
}

function ControlledPopover({
  anchorElement,
  initialPaint,
  initialOpacity,
  documentColors = [],
  advanced,
  onUpdate,
}: {
  anchorElement: HTMLElement;
  initialPaint: Paint;
  initialOpacity: number;
  documentColors?: readonly RGBA[];
  advanced?: React.ReactNode;
  onUpdate: (paint: Paint, opacity: number) => void;
}) {
  const [paint, setPaint] = useState(initialPaint);
  const [opacity, setOpacity] = useState(initialOpacity);

  return (
    <ColorPickerPopover
      anchorElement={anchorElement}
      paint={paint}
      opacity={opacity}
      capabilities={FULL_CAPABILITIES}
      documentColors={documentColors}
      advanced={advanced}
      surface={SURFACE}
      onChange={(nextPaint, nextOpacity) => {
        setPaint(nextPaint);
        setOpacity(nextOpacity);
        onUpdate(nextPaint, nextOpacity);
      }}
      onClose={noop}
    />
  );
}

function selectGradientStop(stopId: string): void {
  const stop = document.querySelector(
    `[data-gradient-stop-id="${stopId}"]`,
  ) as HTMLElement;
  stop.setPointerCapture = vi.fn();
  stop.hasPointerCapture = vi.fn(() => true);
  stop.releasePointerCapture = vi.fn();
  fireEvent.pointerDown(stop, { pointerId: 21 });
  fireEvent.pointerUp(stop, { pointerId: 21 });
}

describe('<ColorPickerPopover> floating surface', () => {
  it('uses paint categories at the top and shows the subtype select only for gradients', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <ColorPickerPopover
        anchorElement={createAnchor()}
        sidecarBoundaryElement={document.createElement('aside')}
        paint={{ type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } }}
        opacity={1}
        capabilities={FULL_CAPABILITIES}
        documentColors={[{ r: 1, g: 0, b: 0, a: 1 }]}
        advanced={<div>Advanced</div>}
        surface={SURFACE}
        onChange={onChange}
        onClose={noop}
      />,
    );

    expect(
      screen
        .getByRole('button', { name: 'Solid' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      screen
        .getByRole('button', { name: 'Gradient' })
        .getAttribute('aria-pressed'),
    ).toBe('false');
    expect(screen.getByRole('button', { name: 'Image' })).toBeTruthy();
    expect(
      screen.queryByRole('combobox', { name: 'Gradient type' }),
    ).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Paint type' })).toBeNull();

    expect(
      screen.getByRole('application', {
        name: 'Color saturation and brightness',
      }),
    ).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Opacity' })).toBeTruthy();
    expect(screen.getByText('Document colors')).toBeTruthy();
    expect(screen.getByText('Advanced')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Gradient' }));

    expect(
      screen.getByRole('combobox', { name: 'Gradient type' }),
    ).toBeTruthy();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: 'linear-gradient' }),
      1,
    );
    const [paint] = onChange.mock.calls[0]! as [GradientPaint, number];
    expect(paint.stops).toHaveLength(2);
  });

  it('omits unsupported controls and slots for a solid-only opaque picker', () => {
    render(
      <ColorPickerPopover
        anchorElement={createAnchor()}
        paint={{
          type: 'solid',
          color: { r: 1, g: 1, b: 1, a: 1 },
        }}
        opacity={1}
        capabilities={{
          paintTypes: ['solid'],
          solidOpacity: 'none',
          documentColors: false,
          advanced: false,
          placement: 'anchor',
        }}
        documentColors={[{ r: 1, g: 0, b: 0, a: 1 }]}
        advanced={<div>Advanced</div>}
        surface={SURFACE}
        onChange={noop}
        onClose={noop}
      />,
    );

    expect(screen.queryByRole('combobox', { name: 'Paint type' })).toBeNull();
    expect(screen.queryByRole('slider', { name: 'Opacity' })).toBeNull();
    expect(screen.queryByText('Document colors')).toBeNull();
    expect(screen.queryByText('Advanced')).toBeNull();
  });

  it('places the picker on the requested stack, with its menus over it', async () => {
    const user = userEvent.setup();
    render(
      <ColorPickerPopover
        anchorElement={createAnchor()}
        paint={{ type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } }}
        opacity={1}
        capabilities={FULL_CAPABILITIES}
        surface={SURFACE}
        stacking={{ surfaceZIndex: 1001 }}
        className='legacy-picker-layer'
        onChange={noop}
        onClose={noop}
      />,
    );

    const surface = screen.getByRole('dialog', { name: 'Color picker' });
    expect(surface.style.zIndex).toBe('1001');
    expect(surface.classList.contains('legacy-picker-layer')).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Gradient' }));
    await user.click(screen.getByRole('combobox', { name: 'Gradient type' }));
    // Its own menus open over it, whatever stack it stands on.
    const layer = Number(
      /z-\[(\d+)\]/.exec(screen.getByRole('listbox').className)?.[1],
    );
    expect(layer).toBeGreaterThan(1001);
  });

  it('opens Image without a paint write, then uploads with the existing opacity', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const uploaded: ImagePaint = {
      type: 'image',
      imageHash: 'uploaded-image',
      scaleMode: 'fill',
    };
    const onImagePick = vi.fn(async () => uploaded);
    render(
      <ColorPickerPopover
        anchorElement={createAnchor()}
        paint={{ type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } }}
        opacity={0.6}
        capabilities={FULL_CAPABILITIES}
        surface={SURFACE}
        onImagePick={onImagePick}
        onChange={onChange}
        onClose={noop}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Image' }));
    expect(
      screen.queryByRole('combobox', { name: 'Gradient type' }),
    ).toBeNull();
    expect(onImagePick).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Upload' }));

    expect(onImagePick).toHaveBeenCalledOnce();
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(uploaded, 0.6);
  });

  it('switches an image paint between smooth and pixelated, and keeps the choice on replace', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const smooth: ImagePaint = {
      type: 'image',
      imageHash: 'sprite',
      scaleMode: 'fit',
    };
    const pixelated: ImagePaint = { ...smooth, scaling: 'pixelated' };
    const replacement: ImagePaint = {
      type: 'image',
      imageHash: 'other-sprite',
      scaleMode: 'fill',
    };
    const anchor = createAnchor();
    function Picker() {
      const [paint, setPaint] = useState<Paint>(smooth);
      return (
        <ColorPickerPopover
          anchorElement={anchor}
          paint={paint}
          opacity={0.6}
          capabilities={FULL_CAPABILITIES}
          surface={SURFACE}
          imagePreviewSrc='data:image/png;base64,iVBORw=='
          onImagePick={async () => replacement}
          onChange={(next, opacity) => {
            onChange(next, opacity);
            setPaint(next);
          }}
          onClose={noop}
        />
      );
    }
    const button = (name: string) => screen.getByRole('button', { name });
    render(<Picker />);
    expect(button('Smooth').getAttribute('aria-pressed')).toBe('true');

    await user.click(button('Pixelated'));
    expect(onChange).toHaveBeenLastCalledWith(pixelated, 0.6);
    expect(button('Pixelated').getAttribute('aria-pressed')).toBe('true');

    await user.click(button('Replace'));
    expect(onChange).toHaveBeenLastCalledWith(
      { ...replacement, scaling: 'pixelated' },
      0.6,
    );

    // Smooth is the absence of the field, so a plain image stays a plain image.
    await user.click(button('Smooth'));
    expect(onChange.mock.lastCall).toStrictEqual([replacement, 0.6]);

    // Choosing what is already chosen is no edit.
    const edits = onChange.mock.calls.length;
    await user.click(button('Smooth'));
    expect(onChange.mock.calls.length).toBe(edits);
  });

  it('holds the scaling while a replacement picture uploads, so no choice is lost', async () => {
    const user = userEvent.setup();
    const image: ImagePaint = {
      type: 'image',
      imageHash: 'sprite',
      scaleMode: 'fill',
    };
    let finishUpload = (_paint: ImagePaint | null): void => {};
    render(
      <ColorPickerPopover
        anchorElement={createAnchor()}
        paint={image}
        opacity={1}
        capabilities={FULL_CAPABILITIES}
        surface={SURFACE}
        onImagePick={() =>
          new Promise((resolve) => {
            finishUpload = resolve;
          })
        }
        onChange={noop}
        onClose={noop}
      />,
    );
    const pixelated = () =>
      screen.getByRole<HTMLButtonElement>('button', { name: 'Pixelated' });
    expect(pixelated().disabled).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Replace' }));
    expect(pixelated().disabled).toBe(true);
    await act(async () => finishUpload(null));
    expect(pixelated().disabled).toBe(false);
  });

  it('shows the image branch for an existing image paint', () => {
    render(
      <ColorPickerPopover
        anchorElement={createAnchor()}
        paint={{ type: 'image', imageHash: 'image-hash', scaleMode: 'fill' }}
        opacity={1}
        capabilities={FULL_CAPABILITIES}
        surface={SURFACE}
        imagePreviewSrc='data:image/png;base64,iVBORw=='
        onImagePick={vi.fn()}
        onChange={noop}
        onClose={noop}
      />,
    );

    expect(
      screen
        .getByRole('button', { name: 'Image' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(screen.getByRole('button', { name: 'Replace' })).toBeTruthy();
    const preview = screen.getByRole('img', { name: 'Image fill preview' });
    expect(preview.getAttribute('src')).toBe('data:image/png;base64,iVBORw==');
    expect(preview.classList.contains('object-contain')).toBe(true);
    expect(preview.parentElement?.style.backgroundImage).toContain(
      'linear-gradient',
    );
    expect(
      screen.queryByRole('application', {
        name: 'Color saturation and brightness',
      }),
    ).toBeNull();
  });

  it('closes on Escape without emitting a compensating color change', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onChange = vi.fn();
    render(
      <ColorPickerPopover
        anchorElement={createAnchor()}
        paint={{ type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } }}
        opacity={1}
        capabilities={FULL_CAPABILITIES}
        surface={SURFACE}
        onChange={onChange}
        onClose={onClose}
      />,
    );

    await user.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('closes on outside press without emitting a compensating color change', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onChange = vi.fn();
    render(
      <ColorPickerPopover
        anchorElement={createAnchor()}
        paint={{ type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } }}
        opacity={1}
        capabilities={FULL_CAPABILITIES}
        surface={SURFACE}
        onChange={onChange}
        onClose={onClose}
      />,
    );

    await user.click(document.body);

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('moves the hue handle before the controlled paint commits', () => {
    let hueSeenByPreview = '';
    const anchorElement = createAnchor();
    const onChange = vi.fn(() => {
      hueSeenByPreview =
        screen
          .getByRole('slider', { name: 'Hue' })
          .getAttribute('aria-valuenow') ?? '';
    });
    const view = render(
      <ColorPickerPopover
        anchorElement={anchorElement}
        paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }}
        opacity={1}
        capabilities={SOLID_CAPABILITIES}
        surface={SURFACE}
        onChange={onChange}
        onClose={noop}
      />,
    );
    const hue = screen.getByRole('slider', { name: 'Hue' });
    hue.getBoundingClientRect = () => new DOMRect(0, 0, 100, 12);

    fireEvent.pointerDown(hue, { pointerId: 7, clientX: 0 });
    fireEvent.pointerMove(hue, { pointerId: 7, clientX: 50 });

    expect(hueSeenByPreview).toBe('180');
    expect(hue.getAttribute('aria-valuenow')).toBe('180');

    fireEvent.pointerUp(hue, { pointerId: 7, clientX: 50 });
    expect(hue.getAttribute('aria-valuenow')).toBe('180');

    // Once the controlled paint catches up, returning to the original color
    // (for example via undo) must not revive the completed interaction draft.
    view.rerender(
      <ColorPickerPopover
        anchorElement={anchorElement}
        paint={{ type: 'solid', color: { r: 0, g: 1, b: 1, a: 1 } }}
        opacity={1}
        capabilities={SOLID_CAPABILITIES}
        surface={SURFACE}
        onChange={onChange}
        onClose={noop}
      />,
    );
    view.rerender(
      <ColorPickerPopover
        anchorElement={anchorElement}
        paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }}
        opacity={1}
        capabilities={SOLID_CAPABILITIES}
        surface={SURFACE}
        onChange={onChange}
        onClose={noop}
      />,
    );
    expect(hue.getAttribute('aria-valuenow')).toBe('0');
  });

  it('edits hue, saturation and opacity through focusable keyboard controls', async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();
    render(
      <ControlledPopover
        anchorElement={createAnchor()}
        initialPaint={{
          type: 'solid',
          color: { r: 1, g: 0, b: 0, a: 1 },
        }}
        initialOpacity={1}
        onUpdate={onUpdate}
      />,
    );

    const hue = screen.getByRole('slider', { name: 'Hue' });
    hue.focus();
    await user.keyboard('{ArrowRight}');

    expect(hue.tabIndex).toBe(0);
    expect(hue.getAttribute('aria-valuenow')).toBe('1');
    expect(onUpdate).toHaveBeenCalledOnce();
    onUpdate.mockClear();

    const area = screen.getByRole('application', {
      name: 'Color saturation and brightness',
    });
    area.focus();
    await user.keyboard('{ArrowLeft}');

    expect(area.tabIndex).toBe(0);
    expect(onUpdate).toHaveBeenCalledOnce();
    onUpdate.mockClear();

    const opacity = screen.getByRole('slider', { name: 'Opacity' });
    opacity.focus();
    await user.keyboard('{ArrowLeft}');

    expect(opacity.tabIndex).toBe(0);
    expect(opacity.getAttribute('aria-valuenow')).toBe('99');
    expect(onUpdate).toHaveBeenCalledOnce();
  });

  it('cancels an active drag on unmount without a flushSync lifecycle warning', () => {
    const onInteractionCancel = vi.fn();
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    try {
      const view = render(
        <ColorPickerPopover
          anchorElement={createAnchor()}
          paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }}
          opacity={1}
          capabilities={SOLID_CAPABILITIES}
          surface={SURFACE}
          onChange={noop}
          onClose={noop}
          onInteractionCancel={onInteractionCancel}
        />,
      );
      const hue = screen.getByRole('slider', { name: 'Hue' });
      hue.getBoundingClientRect = () => new DOMRect(0, 0, 100, 12);

      fireEvent.pointerDown(hue, { pointerId: 9, clientX: 0 });
      view.unmount();

      expect(onInteractionCancel).toHaveBeenCalledTimes(1);
      expect(consoleError.mock.calls.flat().join(' ')).not.toContain(
        'flushSync was called from inside a lifecycle method',
      );
    } finally {
      consoleError.mockRestore();
    }
  });
});

describe('<ColorPickerPopover> solid opacity dispatch', () => {
  it('shows effective opacity and normalizes color alpha when paint-opacity is edited', () => {
    const onChange = vi.fn();
    render(
      <ColorPickerPopover
        anchorElement={createAnchor()}
        paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 0.5 } }}
        opacity={0.8}
        capabilities={SOLID_CAPABILITIES}
        surface={SURFACE}
        onChange={onChange}
        onClose={noop}
      />,
    );

    const slider = screen.getByRole('slider', { name: 'Opacity' });
    expect(slider.getAttribute('aria-valuenow')).toBe('40');
    const checkerboard = slider.parentElement?.firstElementChild as HTMLElement;
    const style = checkerboard.getAttribute('style') ?? '';
    expect(checkerboard.style.backgroundColor).toBe('rgb(255, 255, 255)');
    expect(style).toContain('rgb(217, 217, 217)');
    expect(style).not.toContain('rgb(255, 0, 0)');

    editOpacity(0.6);

    expect(onChange).toHaveBeenLastCalledWith(
      { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      0.6,
    );
  });

  it('edits RGBA alpha without changing row opacity in color-alpha mode', () => {
    const onChange = vi.fn();
    render(
      <ColorPickerPopover
        anchorElement={createAnchor()}
        paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 0.25 } }}
        opacity={0.8}
        capabilities={{ ...SOLID_CAPABILITIES, solidOpacity: 'color-alpha' }}
        surface={SURFACE}
        onChange={onChange}
        onClose={noop}
      />,
    );

    editOpacity(0.6);

    expect(onChange).toHaveBeenLastCalledWith(
      { type: 'solid', color: { r: 1, g: 0, b: 0, a: 0.6 } },
      0.8,
    );
  });

  it('preserves alpha when editing a non-opacity color channel', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <ColorPickerPopover
        anchorElement={createAnchor()}
        paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 0.25 } }}
        opacity={0.8}
        capabilities={{ ...SOLID_CAPABILITIES, solidOpacity: 'color-alpha' }}
        surface={SURFACE}
        onChange={onChange}
        onClose={noop}
      />,
    );

    const hex = screen.getByRole('textbox', { name: 'Hex color' });
    await user.clear(hex);
    await user.type(hex, '#00FF00');
    await user.tab();

    expect(onChange).toHaveBeenLastCalledWith(
      { type: 'solid', color: { r: 0, g: 1, b: 0, a: 0.25 } },
      0.8,
    );
  });
});

describe('<ColorPickerPopover> single type selector preserves stops', () => {
  it("switching linear → radial via the tab keeps the user's stops", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const linear: GradientPaint = {
      type: 'linear-gradient',
      stops: THREE_STOPS,
      angle: 45,
    };

    render(
      <ColorPickerPopover
        anchorElement={createAnchor()}
        paint={linear}
        opacity={1}
        capabilities={FULL_CAPABILITIES}
        surface={SURFACE}
        onChange={onChange}
        onClose={noop}
      />,
    );

    expect(
      screen.getAllByRole('combobox', { name: 'Gradient type' }),
    ).toHaveLength(1);
    await user.click(screen.getByRole('combobox', { name: 'Gradient type' }));
    await user.click(screen.getByRole('option', { name: 'Radial' }));

    expect(onChange).toHaveBeenCalled();
    const [nextPaint] = onChange.mock.calls.at(-1)! as [Paint, number];
    expect(nextPaint.type).toBe('radial-gradient');
    // Regression trap: the 3 custom stops survive the subtype switch intact.
    expect((nextPaint as GradientPaint).stops).toEqual(THREE_STOPS);
  });

  it('restores edited stops across Linear → Radial → Solid → Radial', async () => {
    const chosen: RGBA = { r: 0.2, g: 0.8, b: 0.4, a: 0.35 };
    let latestPaint: Paint = {
      type: 'linear-gradient',
      stops: THREE_STOPS,
      angle: 45,
    };
    let latestOpacity = 0.72;
    render(
      <ControlledPopover
        anchorElement={createAnchor()}
        initialPaint={latestPaint}
        initialOpacity={latestOpacity}
        documentColors={[chosen]}
        advanced={<div>Advanced</div>}
        onUpdate={(paint, opacity) => {
          latestPaint = paint;
          latestOpacity = opacity;
        }}
      />,
    );

    expect(screen.getAllByText('Document colors')).toHaveLength(1);
    expect(screen.queryByText('Advanced')).toBeNull();

    selectGradientStop('green');
    await userEvent.click(screen.getByRole('button', { name: 'Use #33CC66' }));
    const editedStops = (latestPaint as GradientPaint).stops;

    expect(
      screen.getAllByRole('combobox', { name: 'Gradient type' }),
    ).toHaveLength(1);
    await choosePaintType('Radial');
    await choosePaintType('Solid');
    expect(latestPaint).toEqual({ type: 'solid', color: chosen });
    await choosePaintType('Radial');

    expect(latestPaint.type).toBe('radial-gradient');
    expect((latestPaint as GradientPaint).stops).toEqual(editedStops);
    expect(
      (latestPaint as GradientPaint).stops.find((stop) => stop.id === 'green')
        ?.color,
    ).toEqual(chosen);
    expect(
      (latestPaint as GradientPaint).stops.find((stop) => stop.id === 'red')
        ?.color,
    ).toEqual(THREE_STOPS[0]!.color);
    expect(latestOpacity).toBe(0.72);
  });

  it('changes selected-stop alpha without changing whole-gradient opacity', () => {
    let latestPaint: Paint = {
      type: 'linear-gradient',
      stops: THREE_STOPS,
      angle: 45,
    };
    let latestOpacity = 0.72;
    render(
      <ControlledPopover
        anchorElement={createAnchor()}
        initialPaint={latestPaint}
        initialOpacity={latestOpacity}
        onUpdate={(paint, opacity) => {
          latestPaint = paint;
          latestOpacity = opacity;
        }}
      />,
    );

    selectGradientStop('green');
    editOpacity(0.35);

    expect(
      (latestPaint as GradientPaint).stops.find((stop) => stop.id === 'green')
        ?.color.a,
    ).toBeCloseTo(0.35);
    expect(
      (latestPaint as GradientPaint).stops.find((stop) => stop.id === 'red')
        ?.color,
    ).toEqual(THREE_STOPS[0]!.color);
    expect(latestOpacity).toBe(0.72);
  });
});

describe('<ColorPickerPopover> preserves the gradient transform across a kind switch', () => {
  /** 90° rotation about the normalized centre (0.5, 0.5). */
  const ROT_90: GradientTransform = [0, -1, 1, 1, 0, 0];

  it('carries the rotation transform when switching radial → diamond (both Rotate-driven)', async () => {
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
        anchorElement={createAnchor()}
        paint={radial}
        opacity={1}
        capabilities={FULL_CAPABILITIES}
        surface={SURFACE}
        onChange={onChange}
        onClose={noop}
      />,
    );

    await choosePaintType('Diamond');

    const [nextPaint] = onChange.mock.calls.at(-1)! as [Paint, number];
    expect(nextPaint.type).toBe('diamond-gradient');
    // Regression trap: the rotation survives the kind switch (previously dropped).
    expect((nextPaint as GradientPaint).transform).toEqual(ROT_90);
    expect((nextPaint as GradientPaint).stops).toEqual(THREE_STOPS);
  });

  it('does NOT carry the transform onto an angle-driven kind (radial → linear)', async () => {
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
        anchorElement={createAnchor()}
        paint={radial}
        opacity={1}
        capabilities={FULL_CAPABILITIES}
        surface={SURFACE}
        onChange={onChange}
        onClose={noop}
      />,
    );

    await choosePaintType('Linear');

    const [nextPaint] = onChange.mock.calls.at(-1)! as [Paint, number];
    expect(nextPaint.type).toBe('linear-gradient');
    // Linear rotates via its own `angle` field and exposes no Rotate control; a
    // carried affine would be an invisible, uneditable rotation there.
    expect((nextPaint as GradientPaint).transform).toBeUndefined();
  });
});

describe('<ColorPickerPopover> eyedropper', () => {
  it('turns sampling off on a second button click without changing the paint or closing the picker', async () => {
    let pick!: (color: RGBA) => void;
    const cancel = vi.fn();
    const requestColorSample = vi.fn((onPick: (color: RGBA) => void) => {
      pick = onPick;
      return cancel;
    });
    const onChange = vi.fn();
    const onClose = vi.fn();
    render(
      <ColorPickerPopover
        anchorElement={createAnchor()}
        paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }}
        opacity={1}
        capabilities={SOLID_CAPABILITIES}
        surface={SURFACE}
        requestColorSample={requestColorSample}
        onChange={onChange}
        onClose={onClose}
      />,
    );
    const button = screen.getByRole('button', { name: 'Eyedropper' });
    await userEvent.click(button);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(button);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(cancel).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
    act(() => pick({ r: 0, g: 1, b: 0, a: 1 }));
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.click(button);
    expect(requestColorSample).toHaveBeenCalledTimes(2);
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });

  it('preserves solid alpha and opacity when a sample is applied once', async () => {
    let pick!: (color: RGBA) => void;
    const requestColorSample = vi.fn((onPick: (color: RGBA) => void) => {
      pick = onPick;
      return vi.fn();
    });
    const onChange = vi.fn();
    render(
      <ColorPickerPopover
        anchorElement={createAnchor()}
        paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 0.3 } }}
        opacity={0.6}
        capabilities={SOLID_CAPABILITIES}
        surface={SURFACE}
        requestColorSample={requestColorSample}
        onChange={onChange}
        onClose={noop}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Eyedropper' }));
    act(() => {
      pick({ r: 0, g: 1, b: 0, a: 1 });
      pick({ r: 0, g: 0, b: 1, a: 1 });
    });
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledWith(
      { type: 'solid', color: { r: 0, g: 1, b: 0, a: 0.3 } },
      0.6,
    );
  });

  it('applies I to the selected gradient stop and keeps the picker through a canvas press and Escape', async () => {
    let pick!: (color: RGBA) => void;
    const requestColorSample = vi.fn(
      (onPick: (color: RGBA) => void, onCancel: () => void) => {
        pick = onPick;
        return onCancel;
      },
    );
    const onChange = vi.fn();
    const onClose = vi.fn();
    render(
      <ColorPickerPopover
        anchorElement={createAnchor()}
        paint={{ type: 'linear-gradient', angle: 45, stops: THREE_STOPS }}
        opacity={0.72}
        capabilities={FULL_CAPABILITIES}
        surface={SURFACE}
        requestColorSample={requestColorSample}
        onChange={onChange}
        onClose={onClose}
      />,
    );
    selectGradientStop('green');
    await userEvent.keyboard('i');
    await userEvent.click(document.body);
    expect(onClose).not.toHaveBeenCalled();
    act(() => pick({ r: 0.2, g: 0.4, b: 0.8, a: 1 }));
    const next = onChange.mock.calls[0]?.[0] as GradientPaint;
    expect(next.stops.find((stop) => stop.id === 'green')?.color).toEqual({
      r: 0.2,
      g: 0.4,
      b: 0.8,
      a: THREE_STOPS[1]!.color.a,
    });
    expect(next.stops.find((stop) => stop.id === 'red')).toEqual(
      THREE_STOPS[0],
    );
    expect(onChange.mock.calls[0]?.[1]).toBe(0.72);
    await userEvent.keyboard('i');
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Color picker' })).toBeTruthy();
    expect(onChange).toHaveBeenCalledOnce();
  });

  it('cancels an active request on unmount and ignores its later callback', async () => {
    let pick!: (color: RGBA) => void;
    const cancellation = vi.fn();
    const onChange = vi.fn();
    const view = render(
      <ColorPickerPopover
        anchorElement={createAnchor()}
        paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }}
        opacity={1}
        capabilities={SOLID_CAPABILITIES}
        surface={SURFACE}
        requestColorSample={(onPick) => {
          pick = onPick;
          return cancellation;
        }}
        onChange={onChange}
        onClose={noop}
      />,
    );
    await userEvent.keyboard('i');
    view.unmount();
    act(() => pick({ r: 0, g: 1, b: 0, a: 1 }));
    expect(cancellation).toHaveBeenCalledOnce();
    expect(onChange).not.toHaveBeenCalled();
  });
});

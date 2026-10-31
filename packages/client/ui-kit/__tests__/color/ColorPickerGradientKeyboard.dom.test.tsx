import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { GradientPaint, Paint } from '@repo/paint';
import { ColorPickerPopover } from '../../src/color/ColorPickerPopover';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

const STOPS = [
  { id: 'red', position: 0, color: { r: 1, g: 0, b: 0, a: 0.4 } },
  { id: 'green', position: 0.4, color: { r: 0, g: 1, b: 0, a: 1 } },
  { id: 'blue', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
];
const INITIAL: GradientPaint = {
  type: 'linear-gradient',
  angle: 30,
  stops: STOPS,
};

function setup() {
  const anchor = document.createElement('button');
  const canvas = document.createElement('canvas');
  canvas.tabIndex = 0;
  document.body.append(anchor, canvas);
  let latest: Paint = INITIAL;
  const onUpdate = vi.fn();
  function Picker() {
    const [paint, setPaint] = useState<Paint>(INITIAL);
    const [open, setOpen] = useState(true);
    return (
      open && (
        <ColorPickerPopover
          anchorElement={anchor}
          paint={paint}
          opacity={0.7}
          capabilities={{
            paintTypes: ['solid', 'linear-gradient'],
            solidOpacity: 'paint-opacity',
            documentColors: false,
            advanced: false,
            placement: 'anchor',
          }}
          surface={{ width: 264, radius: 10, gap: 8, viewportPadding: 12 }}
          extraTab={{ title: 'Tokens', icon: null, content: <p>Tokens</p> }}
          onChange={(next, opacity) => {
            latest = next;
            setPaint(next);
            onUpdate(next, opacity);
          }}
          onClose={() => setOpen(false)}
        />
      )
    );
  }
  const mounted = render(<Picker />);
  canvas.focus();
  return { ...mounted, canvas, onUpdate, paint: () => latest };
}

function stop(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    `[data-gradient-stop-id="${id}"]`,
  );
  if (!element) throw new Error(`Missing stop ${id}`);
  return element;
}

async function selectStop(
  user: ReturnType<typeof userEvent.setup>,
  id: string,
) {
  await user.click(stop(id));
}

it.each(['Backspace', 'Delete'])(
  'deletes the mouse-selected stop with %s before canvas shortcuts',
  async (key) => {
    const canvasShortcut = vi.fn();
    window.addEventListener('keydown', canvasShortcut);
    try {
      const picker = setup();
      const user = userEvent.setup();
      await selectStop(user, 'green');
      expect(document.activeElement).toBe(stop('green'));
      await user.keyboard(`{${key}}`);
      expect(picker.paint()).toEqual({
        ...INITIAL,
        stops: [STOPS[0], STOPS[2]],
      });
      expect(picker.onUpdate).toHaveBeenLastCalledWith(picker.paint(), 0.7);
      expect(canvasShortcut).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', canvasShortcut);
    }
  },
);

it('owns deletion while canvas still has focus and keeps the final stop', async () => {
  const picker = setup();
  const user = userEvent.setup();
  expect(document.activeElement).toBe(picker.canvas);
  await user.keyboard('{Backspace}{Delete}');
  expect(picker.paint()).toEqual({ ...INITIAL, stops: [STOPS[2]] });
  expect(stop('blue').tabIndex).toBe(0);
  expect(screen.getByTestId('gradient-stop-bar').style.background).toBe(
    'rgb(0, 0, 255)',
  );
  picker.onUpdate.mockClear();
  const event = new KeyboardEvent('keydown', {
    key: 'Backspace',
    bubbles: true,
    cancelable: true,
  });
  picker.canvas.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(picker.onUpdate).not.toHaveBeenCalled();
});

it.each(['Hex color', 'Angle'])(
  'keeps native deletion in the %s input',
  async (label) => {
    const picker = setup();
    const input = screen.getByLabelText<HTMLInputElement>(label);
    const user = userEvent.setup();
    await user.click(input);
    const before = input.value;
    await user.keyboard('{End}{Backspace}');
    expect(input.value).toBe(before.slice(0, -1));
    expect(picker.paint()).toMatchObject({ stops: STOPS });
  },
);

it('transfers keyboard focus from text editing to a mouse-selected stop', async () => {
  const picker = setup();
  const user = userEvent.setup();
  await user.click(screen.getByLabelText('Hex color'));
  await selectStop(user, 'green');
  expect(document.activeElement).toBe(stop('green'));
  await userEvent.setup().keyboard('{Backspace}');
  expect(picker.paint()).toMatchObject({ stops: [STOPS[0], STOPS[2]] });
});

it.each(['Hue', 'Opacity', 'Color saturation and brightness'])(
  'deletes the selected stop while %s owns focus',
  async (label) => {
    const picker = setup();
    const user = userEvent.setup();
    await selectStop(user, 'green');
    screen.getByLabelText(label).focus();
    await user.keyboard('{Delete}');
    expect(picker.paint()).toMatchObject({ stops: [STOPS[0], STOPS[2]] });
  },
);

it('does not remove a stop in an active drag, and resumes after release', async () => {
  const picker = setup();
  const user = userEvent.setup();
  await user.pointer({ keys: '[MouseLeft>]', target: stop('green') });
  const event = new KeyboardEvent('keydown', {
    key: 'Delete',
    bubbles: true,
    cancelable: true,
  });
  stop('green').dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(picker.onUpdate).not.toHaveBeenCalled();
  await user.pointer({ keys: '[/MouseLeft]', target: stop('green') });
  await user.keyboard('{Delete}');
  expect(picker.paint()).toMatchObject({ stops: [STOPS[0], STOPS[2]] });
});

it('keeps the same selection after visiting Tokens and releases ownership on other tabs', async () => {
  const picker = setup();
  const user = userEvent.setup();
  await selectStop(user, 'green');
  await user.click(screen.getByRole('button', { name: 'Tokens' }));
  const event = new KeyboardEvent('keydown', {
    key: 'Delete',
    bubbles: true,
    cancelable: true,
  });
  picker.canvas.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
  await user.click(screen.getByRole('button', { name: 'Gradient' }));
  expect(stop('green').tabIndex).toBe(0);
  await user.keyboard('{Delete}');
  expect(picker.paint()).toMatchObject({ stops: [STOPS[0], STOPS[2]] });
  await user.click(screen.getByRole('button', { name: 'Solid' }));
  const solid = new KeyboardEvent('keydown', {
    key: 'Delete',
    bubbles: true,
    cancelable: true,
  });
  picker.canvas.dispatchEvent(solid);
  expect(solid.defaultPrevented).toBe(false);
});

it('releases deletion ownership when the picker closes', async () => {
  const picker = setup();
  await userEvent.setup().keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  const event = new KeyboardEvent('keydown', {
    key: 'Delete',
    bubbles: true,
    cancelable: true,
  });
  picker.canvas.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
});

it('uses the same one-stop minimum for double-click deletion', async () => {
  const picker = setup();
  const user = userEvent.setup();
  await user.dblClick(stop('green'));
  await user.dblClick(stop('blue'));
  await user.dblClick(stop('red'));
  expect(picker.paint()).toEqual({ ...INITIAL, stops: [STOPS[0]] });
});

it('lets keyboard arrows edit the pointer-focused slider', async () => {
  const picker = setup();
  const hue = screen.getByRole('slider', { name: 'Hue' });
  hue.getBoundingClientRect = () => new DOMRect(0, 0, 360, 12);
  const user = userEvent.setup();
  await user.pointer([
    { keys: '[MouseLeft>]', target: hue, coords: { clientX: 100 } },
    { keys: '[/MouseLeft]', target: hue, coords: { clientX: 100 } },
  ]);
  expect(document.activeElement).toBe(hue);
  picker.onUpdate.mockClear();
  await user.keyboard('{ArrowRight}');
  expect(hue.getAttribute('aria-valuenow')).toBe('101');
  expect(picker.onUpdate).toHaveBeenCalledOnce();
});

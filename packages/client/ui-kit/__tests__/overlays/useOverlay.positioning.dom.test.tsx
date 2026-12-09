import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import {
  useOverlay,
  type OverlayAnchor,
  type UseOverlayOptions,
} from '../../src/overlays/useOverlay';

let bounds: WeakMap<HTMLElement, () => DOMRect>;

beforeEach(() => {
  bounds = new WeakMap();
  const measure = (element: HTMLElement): DOMRect => {
    if (!element.isConnected) return new DOMRect();
    if (element === document.body || element === document.documentElement)
      return new DOMRect(0, 0, 1024, 768);
    return (
      bounds.get(element)?.() ??
      new DOMRect(
        0,
        0,
        Number.parseFloat(element.style.width) || 40,
        Number.parseFloat(element.style.height) || 20,
      )
    );
  };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      return measure(this);
    },
  );
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(
    function (this: HTMLElement) {
      return measure(this).width;
    },
  );
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(
    function (this: HTMLElement) {
      return measure(this).height;
    },
  );
  vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(
    1024,
  );
  vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(
    768,
  );
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function trigger(rect = new DOMRect(400, 260, 40, 20)) {
  const element = document.createElement('button');
  document.body.append(element);
  bounds.set(element, () => rect);
  return element;
}

function Overlay({
  anchor,
  width = 200,
  height = 150,
  onDismiss = () => {},
  ...positioning
}: {
  anchor: OverlayAnchor | null;
  width?: number;
  height?: number;
  onDismiss?: () => void;
} & Pick<UseOverlayOptions, 'placement' | 'gap' | 'viewportPadding'>) {
  const { setFloating, floatingStyles, getFloatingProps } = useOverlay({
    open: true,
    anchor,
    placement: 'bottom-start',
    ...positioning,
    onOpenChange: (open) => {
      if (!open) onDismiss();
    },
  });
  return (
    <div
      ref={setFloating}
      style={{ ...floatingStyles, width, height }}
      {...getFloatingProps({ 'aria-label': 'Overlay' })}
    >
      content
    </div>
  );
}

it.each(['virtual', 'rect', 'point'] as const)(
  'replaces a %s position anchor with the current HTML element',
  async (kind) => {
    const anchor =
      kind === 'virtual'
        ? { getBoundingClientRect: () => new DOMRect(80, 90, 0, 0) }
        : kind === 'rect'
          ? new DOMRect(80, 90, 0, 0)
          : { x: 80, y: 90 };
    const { rerender } = render(<Overlay anchor={anchor} />);
    const overlay = screen.getByRole('dialog', { name: 'Overlay' });
    await waitFor(() =>
      expect(overlay.style.transform).toBe('translate(80px, 94px)'),
    );
    const element = trigger();
    rerender(<Overlay anchor={element} />);
    await waitFor(() =>
      expect(overlay.style.transform).toBe('translate(400px, 284px)'),
    );
  },
);

it('treats a virtual anchor context element as its interaction trigger', async () => {
  const contextElement = trigger();
  const anchor = {
    contextElement,
    getBoundingClientRect: () => new DOMRect(80, 90, 0, 0),
  };
  const onDismiss = vi.fn();
  render(
    <Overlay anchor={anchor} onDismiss={onDismiss} viewportPadding={12} />,
  );
  await waitFor(() =>
    expect(screen.getByRole('dialog').style.transform).toBe(
      'translate(80px, 94px)',
    ),
  );
  fireEvent.pointerDown(contextElement);
  expect(onDismiss).not.toHaveBeenCalled();
  fireEvent.pointerDown(document.body);
  expect(onDismiss).toHaveBeenCalledOnce();
});

it('releases the old geometry when its anchor becomes null and can attach again', async () => {
  const getBoundingClientRect = vi.fn(() => new DOMRect(80, 90, 0, 0));
  const { rerender } = render(<Overlay anchor={null} />);
  const overlay = screen.getByRole('dialog');
  rerender(<Overlay anchor={{ getBoundingClientRect }} />);
  await waitFor(() =>
    expect(overlay.style.transform).toBe('translate(80px, 94px)'),
  );
  rerender(<Overlay anchor={null} />);
  getBoundingClientRect.mockClear();
  await act(async () => {
    fireEvent.resize(window);
  });
  expect(getBoundingClientRect).not.toHaveBeenCalled();
  rerender(<Overlay anchor={trigger()} />);
  await waitFor(() =>
    expect(overlay.style.transform).toBe('translate(400px, 284px)'),
  );
});

it('remeasures live anchors and fits growing content inside the viewport', async () => {
  let rect = new DOMRect(400, 260, 40, 20);
  const anchor = trigger();
  bounds.set(anchor, () => rect);
  const { rerender } = render(<Overlay anchor={anchor} />);
  const overlay = screen.getByRole('dialog');
  await waitFor(() =>
    expect(overlay.style.transform).toBe('translate(400px, 284px)'),
  );
  rect = new DOMRect(400, 600, 40, 20);
  rerender(<Overlay anchor={anchor} height={300} />);
  await act(async () => {
    fireEvent.resize(window);
  });
  await waitFor(() =>
    expect(overlay.style.transform).toBe('translate(400px, 296px)'),
  );
  rect = new DOMRect(400, 260, 40, 20);
  await act(async () => {
    fireEvent.scroll(window);
  });
  await waitFor(() =>
    expect(overlay.style.transform).toBe('translate(400px, 284px)'),
  );
});

it('shifts a growing side panel only as far as necessary and returns when it shrinks', async () => {
  const anchor = trigger(new DOMRect(700, 400, 18, 18));
  const props = {
    anchor,
    width: 264,
    placement: 'left-start',
    gap: 12,
    viewportPadding: 12,
  } as const;
  const { rerender } = render(<Overlay {...props} height={340} />);
  const overlay = screen.getByRole('dialog');
  await waitFor(() =>
    expect(overlay.style.transform).toBe('translate(424px, 400px)'),
  );
  rerender(<Overlay {...props} height={440} />);
  await act(async () => {
    fireEvent.resize(window);
  });
  await waitFor(() =>
    expect(overlay.style.transform).toBe('translate(424px, 316px)'),
  );
  rerender(<Overlay {...props} height={340} />);
  await act(async () => {
    fireEvent.resize(window);
  });
  await waitFor(() =>
    expect(overlay.style.transform).toBe('translate(424px, 400px)'),
  );
});

it('still flips to the opposite side if its preferred side has no room', async () => {
  render(
    <Overlay
      anchor={trigger(new DOMRect(20, 240, 18, 18))}
      width={264}
      height={340}
      placement='left-start'
      gap={12}
      viewportPadding={12}
    />,
  );
  await waitFor(() =>
    expect(screen.getByRole('dialog').style.transform).toBe(
      'translate(50px, 240px)',
    ),
  );
});

it('keeps horizontal alignment stable when a dropdown becomes wider', async () => {
  const anchor = trigger(new DOMRect(700, 160, 18, 18));
  const props = { anchor, height: 200, gap: 12, viewportPadding: 12 };
  const { rerender } = render(<Overlay {...props} width={264} />);
  const overlay = screen.getByRole('dialog');
  await waitFor(() =>
    expect(overlay.style.transform).toBe('translate(700px, 190px)'),
  );
  rerender(<Overlay {...props} width={440} />);
  await act(async () => {
    fireEvent.resize(window);
  });
  await waitFor(() =>
    expect(overlay.style.transform).toBe('translate(572px, 190px)'),
  );
  rerender(<Overlay {...props} width={264} />);
  await act(async () => {
    fireEvent.resize(window);
  });
  await waitFor(() =>
    expect(overlay.style.transform).toBe('translate(700px, 190px)'),
  );
});

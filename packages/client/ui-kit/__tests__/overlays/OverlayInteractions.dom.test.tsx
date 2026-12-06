import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Select } from '../../src/inputs/Select';
import { ContextMenu } from '../../src/overlays';
import { StrictMode } from 'react';
import {
  OverlayProvider,
  OverlayPortal,
  useOverlay,
  useOverlayDismissCapture,
} from '../../src/overlays';

afterEach(cleanup);

function Panel({
  trigger,
  close,
  disabled = false,
  children,
  label = 'Draft',
}: {
  trigger: HTMLElement;
  close: () => void;
  disabled?: boolean;
  children?: React.ReactNode;
  label?: string;
}) {
  const [anchor] = useState(() => new DOMRect(10, 20, 0, 0));
  const { nodeId, setFloating, getFloatingProps } = useOverlay({
    open: true,
    anchor,
    trigger,
    onOpenChange: (open) => {
      if (!open) close();
    },
    dismiss: {
      outsidePress: !disabled,
      ...(disabled ? { canvasPress: false } : {}),
    },
  });
  return (
    <OverlayPortal nodeId={nodeId}>
      <div ref={setFloating} {...getFloatingProps()}>
        <input aria-label={label} defaultValue='' />
        {children}
      </div>
    </OverlayPortal>
  );
}

function Nested({
  disabled = false,
  onClose,
}: {
  disabled?: boolean;
  onClose: () => void;
}) {
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={setTrigger} onClick={() => setOpen(true)}>
        Child
      </button>
      {open && trigger && (
        <Panel
          trigger={trigger}
          close={() => {
            onClose();
            setOpen(false);
          }}
          disabled={disabled}
          label='Child draft'
        />
      )}
    </>
  );
}

function NestedHarness({
  disabled = false,
  down,
  onCloseRequest,
}: {
  disabled?: boolean;
  down: () => void;
  onCloseRequest: (overlay: 'child' | 'parent') => void;
}) {
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const capture = useOverlayDismissCapture();
  return (
    <>
      <button ref={setTrigger} onClick={() => setOpen(true)}>
        Parent
      </button>
      <div {...capture}>
        <canvas aria-label='Canvas' onPointerDown={down} />
      </div>
      {open && trigger && (
        <Panel
          trigger={trigger}
          close={() => {
            onCloseRequest('parent');
            setOpen(false);
          }}
        >
          <Nested
            disabled={disabled}
            onClose={() => onCloseRequest('child')}
          />
        </Panel>
      )}
    </>
  );
}

function Harness({
  down,
  click,
  disabled = false,
  refuseClose = false,
  hover,
  focus,
  onCloseRequest,
}: {
  down: () => void;
  click: () => void;
  disabled?: boolean;
  refuseClose?: boolean;
  hover?: () => void;
  focus?: () => void;
  onCloseRequest?: () => void;
}) {
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const dismissCapture = useOverlayDismissCapture();
  return (
    <>
      <button ref={setTrigger} onClick={() => setOpen(true)}>
        Open
      </button>
      <div
        onPointerDownCapture={(event) => {
          dismissCapture.onPointerDownCapture(event);
          if (!event.defaultPrevented) focus?.();
        }}
      >
        <canvas
          aria-label='Canvas'
          onPointerMove={hover}
          ref={(element) => {
            element?.addEventListener('pointerdown', down);
            element?.addEventListener('click', click);
            return () => {
              element?.removeEventListener('pointerdown', down);
              element?.removeEventListener('click', click);
            };
          }}
        />
      </div>
      {open && trigger && (
        <Panel
          trigger={trigger}
          disabled={disabled}
          close={() => {
            onCloseRequest?.();
            if (!refuseClose) setOpen(false);
          }}
        />
      )}
    </>
  );
}

describe('overlay interactions', () => {
  it('keeps the draft on its trigger and consumes the first canvas press while dismissing', async () => {
    const user = userEvent.setup();
    const down = vi.fn();
    const click = vi.fn();
    const focus = vi.fn();
    render(
      <OverlayProvider>
        <Harness down={down} click={click} focus={focus} />
      </OverlayProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Open' });
    await user.click(trigger);
    const draft = screen.getByLabelText('Draft');
    await user.type(draft, 'pending');
    await user.click(trigger);
    expect(screen.getByLabelText('Draft')).toBe(draft);
    expect(draft).toHaveProperty('value', 'pending');

    const canvas = screen.getByLabelText('Canvas');
    await user.click(canvas);
    expect(screen.queryByLabelText('Draft')).toBeNull();
    expect(down).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();

    await user.click(canvas);
    expect(down).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('lets sampling reach the canvas and consumes presses when a dismissible owner refuses to close', async () => {
    const user = userEvent.setup();
    const down = vi.fn();
    const click = vi.fn();
    const onCloseRequest = vi.fn();
    const surface = (disabled: boolean) => (
      <OverlayProvider>
        <Harness
          down={down}
          click={click}
          disabled={disabled}
          refuseClose={!disabled}
          onCloseRequest={onCloseRequest}
        />
      </OverlayProvider>
    );
    const mounted = render(surface(true));
    await user.click(screen.getByRole('button', { name: 'Open' }));
    const canvas = screen.getByLabelText('Canvas');
    const draft = screen.getByLabelText('Draft');
    await user.click(canvas);
    expect(screen.getByLabelText('Draft')).toBe(draft);
    expect(down).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect(onCloseRequest).not.toHaveBeenCalled();

    mounted.rerender(surface(false));
    expect(screen.getByLabelText('Canvas')).toBe(canvas);
    expect(screen.getByLabelText('Draft')).toBe(draft);
    down.mockClear();
    click.mockClear();
    await user.click(canvas);
    expect(screen.getByLabelText('Draft')).toBe(draft);
    expect(onCloseRequest).toHaveBeenCalledOnce();
    expect(down).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
  });

  it('keeps nested sampling open, closes only the child on Escape, and closes the family from canvas', async () => {
    const user = userEvent.setup();
    const down = vi.fn();
    const closeRequests: ('child' | 'parent')[] = [];
    const surface = (disabled: boolean) => (
      <OverlayProvider>
        <NestedHarness
          down={down}
          disabled={disabled}
          onCloseRequest={(overlay) => closeRequests.push(overlay)}
        />
      </OverlayProvider>
    );
    const mounted = render(surface(true));
    await user.click(screen.getByRole('button', { name: 'Parent' }));
    await user.click(screen.getByRole('button', { name: 'Child' }));
    const parentDraft = screen.getByLabelText('Draft');
    const childDraft = screen.getByLabelText('Child draft');
    const canvas = screen.getByLabelText('Canvas');
    await user.click(canvas);
    expect(screen.getByLabelText('Draft')).toBe(parentDraft);
    expect(screen.getByLabelText('Child draft')).toBe(childDraft);
    expect(down).toHaveBeenCalledTimes(1);
    expect(closeRequests).toEqual([]);
    down.mockClear();

    mounted.rerender(surface(false));
    expect(screen.getByLabelText('Child draft')).toBe(childDraft);
    await user.type(childDraft, 'nested');
    expect(screen.getByLabelText('Draft')).toBe(parentDraft);
    await user.keyboard('{Escape}');
    expect(screen.queryByLabelText('Child draft')).toBeNull();
    expect(screen.getByLabelText('Draft')).toBe(parentDraft);
    expect(closeRequests).toEqual(['child']);
    closeRequests.length = 0;

    await user.click(screen.getByRole('button', { name: 'Child' }));
    const reopened = screen.getByLabelText('Child draft');
    expect(reopened).not.toBe(childDraft);
    expect(reopened).toHaveProperty('value', '');
    expect(screen.getByLabelText('Draft')).toBe(parentDraft);
    await user.type(reopened, 'reopened');
    expect(reopened).toHaveProperty('value', 'reopened');

    await user.click(canvas);
    expect(screen.queryByLabelText('Draft')).toBeNull();
    expect(screen.queryByLabelText('Child draft')).toBeNull();
    expect(closeRequests).toEqual(['child', 'parent']);
    expect(down).not.toHaveBeenCalled();
  });

  it('restores hover after releasing the dismissal press and survives StrictMode lifecycle replay', async () => {
    const user = userEvent.setup();
    const down = vi.fn();
    const hover = vi.fn();
    render(
      <StrictMode>
        <OverlayProvider>
          <Harness down={down} click={() => {}} hover={hover} />
        </OverlayProvider>
      </StrictMode>,
    );
    await user.click(screen.getByRole('button', { name: 'Open' }));
    const canvas = screen.getByLabelText('Canvas');
    await user.click(canvas);
    expect(down).not.toHaveBeenCalled();
    hover.mockClear();
    await user.pointer({
      target: canvas,
      coords: { clientX: 10, clientY: 10 },
    });
    expect(hover).toHaveBeenCalled();
  });

  it('shares canvas dismissal with the standard Select dropdown', async () => {
    function SelectSurface() {
      const capture = useOverlayDismissCapture();
      return (
        <>
          <Select
            aria-label='Size'
            value='small'
            options={[{ label: 'Small', value: 'small' }]}
            onChange={() => {}}
          />
          <div {...capture}>
            <canvas aria-label='Canvas' onPointerDown={down} />
          </div>
        </>
      );
    }
    const user = userEvent.setup();
    const down = vi.fn();
    render(
      <OverlayProvider>
        <SelectSurface />
      </OverlayProvider>,
    );
    await user.click(screen.getByRole('combobox', { name: 'Size' }));
    expect(screen.getByRole('listbox')).toBeTruthy();
    await user.click(screen.getByLabelText('Canvas'));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(down).not.toHaveBeenCalled();
  });

  it('opens a root context menu inside a dialog and closes the family from canvas', async () => {
    const user = userEvent.setup();
    const down = vi.fn();
    function MenuDialog() {
      const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
      const [open, setOpen] = useState(false);
      const capture = useOverlayDismissCapture();
      return (
        <>
          <button ref={setTrigger} onClick={() => setOpen(true)}>
            Parent
          </button>
          <div {...capture}>
            <canvas aria-label='Canvas' onPointerDown={down} />
          </div>
          {open && trigger && (
            <Panel trigger={trigger} close={() => setOpen(false)}>
              <ContextMenu>
                <ContextMenu.Trigger>
                  <button>Menu target</button>
                </ContextMenu.Trigger>
                <ContextMenu.Content>
                  <ContextMenu.Item onSelect={() => {}}>
                    Menu action
                  </ContextMenu.Item>
                </ContextMenu.Content>
              </ContextMenu>
            </Panel>
          )}
        </>
      );
    }
    render(
      <OverlayProvider>
        <MenuDialog />
      </OverlayProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Parent' }));
    await user.pointer({
      target: screen.getByRole('button', { name: 'Menu target' }),
      keys: '[MouseRight]',
    });
    expect(screen.getByRole('menuitem', { name: 'Menu action' })).toBeTruthy();
    expect(screen.getByLabelText('Draft')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menuitem', { name: 'Menu action' })).toBeNull();
    expect(screen.getByLabelText('Draft')).toBeTruthy();
    await user.pointer({
      target: screen.getByRole('button', { name: 'Menu target' }),
      keys: '[MouseRight]',
    });
    await user.click(screen.getByLabelText('Canvas'));
    expect(screen.queryByRole('menuitem', { name: 'Menu action' })).toBeNull();
    expect(screen.queryByLabelText('Draft')).toBeNull();
    expect(down).not.toHaveBeenCalled();
  });
});

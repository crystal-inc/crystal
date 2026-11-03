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

function Nested({ disabled = false }: { disabled?: boolean }) {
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
          close={() => setOpen(false)}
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
}: {
  disabled?: boolean;
  down: () => void;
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
        <Panel trigger={trigger} close={() => setOpen(false)}>
          <Nested disabled={disabled} />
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
}: {
  down: () => void;
  click: () => void;
  disabled?: boolean;
  refuseClose?: boolean;
  hover?: () => void;
  focus?: () => void;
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
            if (!refuseClose) setOpen(false);
          }}
        />
      )}
    </>
  );
}

describe('overlay interactions', () => {
  it('dismisses before native canvas input and consumes the click after unmount', async () => {
    const user = userEvent.setup();
    const down = vi.fn();
    const click = vi.fn();
    const focus = vi.fn();
    render(
      <OverlayProvider>
        <Harness down={down} click={click} focus={focus} />
      </OverlayProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(screen.getByLabelText('Canvas'));
    expect(screen.queryByLabelText('Draft')).toBeNull();
    expect(down).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
    await user.click(screen.getByLabelText('Canvas'));
    expect(down).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('preserves a draft when its trigger is separate from its placement rectangle', async () => {
    const user = userEvent.setup();
    render(
      <OverlayProvider>
        <Harness down={() => {}} click={() => {}} />
      </OverlayProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.type(screen.getByLabelText('Draft'), 'pending');
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByLabelText('Draft')).toHaveProperty('value', 'pending');
  });

  it('still consumes the canvas press when the owner refuses to close', async () => {
    const user = userEvent.setup();
    const down = vi.fn();
    render(
      <OverlayProvider>
        <Harness down={down} click={() => {}} refuseClose />
      </OverlayProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(screen.getByLabelText('Canvas'));
    expect(screen.getByLabelText('Draft')).toBeTruthy();
    expect(down).not.toHaveBeenCalled();
  });

  it('allows intentional canvas input while outside dismissal is disabled for sampling', async () => {
    const user = userEvent.setup();
    const down = vi.fn();
    render(
      <OverlayProvider>
        <Harness down={down} click={() => {}} disabled />
      </OverlayProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(screen.getByLabelText('Canvas'));
    expect(screen.getByLabelText('Draft')).toBeTruthy();
    expect(down).toHaveBeenCalledTimes(1);
  });

  it('keeps a parent while using a portaled child, closes only the child on Escape, and closes the family from canvas', async () => {
    const user = userEvent.setup();
    const down = vi.fn();
    render(
      <OverlayProvider>
        <NestedHarness down={down} />
      </OverlayProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Parent' }));
    await user.click(screen.getByRole('button', { name: 'Child' }));
    await user.type(screen.getByLabelText('Child draft'), 'nested');
    expect(screen.getByLabelText('Draft')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByLabelText('Child draft')).toBeNull();
    expect(screen.getByLabelText('Draft')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Child' }));
    await user.click(screen.getByLabelText('Canvas'));
    expect(screen.queryByLabelText('Draft')).toBeNull();
    expect(screen.queryByLabelText('Child draft')).toBeNull();
    expect(down).not.toHaveBeenCalled();
  });

  it('allows nested sampling without dismissing its parent', async () => {
    const user = userEvent.setup();
    const down = vi.fn();
    render(
      <OverlayProvider>
        <NestedHarness down={down} disabled />
      </OverlayProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Parent' }));
    await user.click(screen.getByRole('button', { name: 'Child' }));
    await user.click(screen.getByLabelText('Canvas'));
    expect(screen.getByLabelText('Draft')).toBeTruthy();
    expect(screen.getByLabelText('Child draft')).toBeTruthy();
    expect(down).toHaveBeenCalledTimes(1);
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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const gesture = vi.hoisted(() => ({
  activeOwner: null as symbol | null,
  begin: vi.fn(() => {
    const owner = Symbol('owner');
    gesture.activeOwner = owner;
    return owner;
  }),
  end: vi.fn((owner?: symbol) => {
    if (owner === undefined || owner === gesture.activeOwner) gesture.activeOwner = null;
  }),
  cancel: vi.fn((owner?: symbol) => {
    if (owner === undefined || owner === gesture.activeOwner) gesture.activeOwner = null;
  }),
  write: vi.fn(),
}));

vi.mock('@/features/editor/core/workspace/useLiveEditSession', () => ({
  useLiveEditSession: () => gesture,
  useOwnedLiveEditSession: () => {
    const owner = React.useRef<symbol | null>(null);
    React.useEffect(() => () => {
      if (owner.current) gesture.cancel(owner.current);
      owner.current = null;
    }, []);
    return {
      begin: () => { owner.current = gesture.begin(); },
      end: () => {
        const token = owner.current;
        owner.current = null;
        if (token) gesture.end(token);
      },
      cancel: () => {
        const token = owner.current;
        owner.current = null;
        if (token) gesture.cancel(token);
      },
      write: gesture.write,
    };
  },
}));
vi.mock('@/features/editor/core/workspace/WorkspaceDocContext', () => ({
  useWorkspaceDoc: () => ({ variableStore: { getFlatContext: () => new Map() } }),
}));
vi.mock('@/features/editor/core/stores/scene', () => ({ useSceneNode: () => undefined }));
vi.mock('@/features/editor/core/values/hooks', () => ({
  useDetachOnEdit: () => vi.fn(),
  useVariablePicker: () => ({
    binding: undefined,
    anchorRect: null,
    openPicker: vi.fn(),
    closePicker: vi.fn(),
    bind: vi.fn(),
    detach: vi.fn(),
  }),
}));
vi.mock('@repo/ui-kit/color', () => ({
  ColorSwatch: ({ onClick }: { onClick?: (e: React.MouseEvent) => void }) => (
    <button aria-label="Open color" onClick={onClick}>open</button>
  ),
  ColorPickerPopover: ({
    onClose,
    onInteractionStart,
    onInteractionEnd,
  }: {
    onClose: () => void;
    onInteractionStart: () => void;
    onInteractionEnd: () => void;
  }) => (
    <div>
      <button aria-label="Start color gesture" onClick={onInteractionStart}>start</button>
      <button aria-label="End color gesture" onClick={onInteractionEnd}>end</button>
      <button aria-label="Close color" onClick={onClose}>close</button>
    </div>
  ),
}));
vi.mock('@/features/editor/ui/values/color/ColorAdvancedSection', () => ({ ColorAdvancedSection: () => null }));
vi.mock('@/features/editor/ui/values/binding/VariableBindingPill', () => ({ VariableBindingPill: () => null }));
vi.mock('@/features/variables/picker/components/VariablePicker', () => ({ VariablePicker: () => null }));

import { ColorInput } from '@/features/editor/ui/properties/inputs/ColorInput';

const paint = { type: 'solid' as const, color: { r: 1, g: 0, b: 0, a: 1 } };

beforeEach(() => {
  vi.clearAllMocks();
  gesture.activeOwner = null;
});
afterEach(cleanup);

describe('ColorInput live-edit lifecycle', () => {
  it('cancels an in-flight gesture when the popover closes', async () => {
    const user = userEvent.setup();
    render(<ColorInput paint={paint} opacity={1} onPaintChange={vi.fn()} />);
    await user.click(screen.getByLabelText('Open color'));
    await user.click(screen.getByLabelText('Start color gesture'));
    await user.click(screen.getByLabelText('Close color'));
    expect(gesture.cancel).toHaveBeenCalledTimes(1);
  });

  it('cancels an in-flight gesture when the owning input unmounts', async () => {
    const user = userEvent.setup();
    const view = render(<ColorInput paint={paint} opacity={1} onPaintChange={vi.fn()} />);
    await user.click(screen.getByLabelText('Open color'));
    await user.click(screen.getByLabelText('Start color gesture'));
    view.unmount();
    expect(gesture.cancel).toHaveBeenCalledTimes(1);
  });

  it('does not cancel picker B when superseded picker A unmounts', async () => {
    const user = userEvent.setup();
    const Inputs = ({ showA }: { showA: boolean }) => (
      <>
        {showA && <ColorInput key="a" paint={paint} opacity={1} onPaintChange={vi.fn()} />}
        <ColorInput key="b" paint={paint} opacity={1} onPaintChange={vi.fn()} />
      </>
    );
    const view = render(<Inputs showA />);

    await user.click(screen.getAllByLabelText('Open color')[0]!);
    await user.click(screen.getByLabelText('Start color gesture'));
    await user.click(screen.getAllByLabelText('Open color')[1]!);
    await user.click(screen.getAllByLabelText('Start color gesture')[1]!);
    const secondOwner = gesture.activeOwner;

    view.rerender(<Inputs showA={false} />);
    expect(gesture.activeOwner).toBe(secondOwner);

    await user.click(screen.getByLabelText('End color gesture'));
    expect(gesture.end).toHaveBeenCalledWith(secondOwner);
    expect(gesture.activeOwner).toBeNull();
  });
});

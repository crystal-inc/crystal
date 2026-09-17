import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRef, type MouseEvent } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useMountEffect } from '@repo/shared/react';

const gesture = vi.hoisted(() => ({
  activeOwner: null as symbol | null,
  begin: vi.fn(() => {
    const owner = Symbol('owner');
    gesture.activeOwner = owner;
    return owner;
  }),
  end: vi.fn((owner?: symbol) => {
    if (owner === undefined || owner === gesture.activeOwner)
      gesture.activeOwner = null;
  }),
  cancel: vi.fn((owner?: symbol) => {
    if (owner === undefined || owner === gesture.activeOwner)
      gesture.activeOwner = null;
  }),
  write: vi.fn(),
}));
const fixture = vi.hoisted(() => ({
  node: undefined as
    | undefined
    | { components: { valueSources?: { sources: Record<string, unknown> } } },
  binding: undefined as undefined | { source: string },
  imageBytes: null as Uint8Array | null,
}));

vi.mock('@/features/editor/core/workspace/useLiveEditSession', () => ({
  useLiveEditSession: () => gesture,
  useOwnedLiveEditSession: () => {
    const owner = useRef<symbol | null>(null);
    useMountEffect(() => {
      return () => {
        if (owner.current) gesture.cancel(owner.current);
        owner.current = null;
      };
    });
    return {
      begin: () => {
        owner.current = gesture.begin();
      },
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
  // The layout asks for the realtime document the route may have opened; a
  // test shell opens none.
  useOptionalWorkspaceDoc: () => null,
  useWorkspaceDoc: () => ({
    tokenStore: { getResolutionContext: () => ({}) },
    getImage: () => fixture.imageBytes,
  }),
}));
vi.mock('@/features/editor/core/stores/scene', () => ({
  useSceneNode: () => fixture.node,
}));
vi.mock('@/features/editor/core/values/hooks', () => ({
  useTokenPicker: () => ({
    binding: fixture.binding,
    anchorRect: null,
    openPicker: vi.fn(),
    closePicker: vi.fn(),
    bind: vi.fn(),
    detach: vi.fn(),
  }),
}));
vi.mock('@repo/ui-kit/color', () => ({
  ColorSwatch: ({
    onClick,
    imagePreviewSrc,
  }: {
    onClick?: (e: MouseEvent) => void;
    imagePreviewSrc?: string;
  }) => (
    <button
      aria-label='Open color'
      data-image-preview-src={imagePreviewSrc}
      onClick={onClick}
    >
      open
    </button>
  ),
  ColorPickerPopover: ({
    anchorElement,
    capabilities,
    documentColors,
    surface,
    onChange,
    onClose,
    onInteractionStart,
    onInteractionEnd,
    onInteractionCancel,
    imagePreviewSrc,
  }: {
    anchorElement?: HTMLElement;
    capabilities?: { placement?: string };
    documentColors?: readonly unknown[];
    surface?: {
      width: number;
      radius: number;
      gap: number;
      viewportPadding: number;
    };
    onChange: (next: typeof paint, opacity: number) => void;
    onClose: () => void;
    onInteractionStart: () => void;
    onInteractionEnd: () => void;
    onInteractionCancel: () => void;
    imagePreviewSrc?: string;
  }) => (
    <div
      data-testid='editor-color-picker'
      data-anchor-tag={anchorElement?.tagName}
      data-document-colors={documentColors?.length}
      data-gap={surface?.gap}
      data-placement={capabilities?.placement}
      data-radius={surface?.radius}
      data-viewport-padding={surface?.viewportPadding}
      data-width={surface?.width}
      data-image-preview-src={imagePreviewSrc}
    >
      <button aria-label='Start color gesture' onClick={onInteractionStart}>
        start
      </button>
      <button aria-label='Change color' onClick={() => onChange(paint, 0.5)}>
        change
      </button>
      <button aria-label='End color gesture' onClick={onInteractionEnd}>
        end
      </button>
      <button aria-label='Cancel color gesture' onClick={onInteractionCancel}>
        cancel
      </button>
      <button aria-label='Close color' onClick={onClose}>
        close
      </button>
    </div>
  ),
}));
vi.mock('@/features/editor/ui/properties/color/useDocumentColors', () => ({
  useDocumentColors: () => [],
}));
vi.mock('@/features/editor/ui/values/color/ColorAdvancedSection', () => ({
  ColorAdvancedSection: () => null,
}));
vi.mock('@/features/editor/ui/values/binding/TokenBindingPill', () => ({
  TokenBindingPill: () => null,
}));
vi.mock('@/features/tokens/picker/components/TokenPicker', () => ({
  TokenPicker: () => null,
}));

import { ColorInput } from '@/features/editor/ui/properties/inputs/ColorInput';

const paint = { type: 'solid' as const, color: { r: 1, g: 0, b: 0, a: 1 } };

beforeEach(() => {
  vi.clearAllMocks();
  gesture.activeOwner = null;
  fixture.node = undefined;
  fixture.binding = undefined;
  fixture.imageBytes = null;
});
afterEach(cleanup);

describe('ColorInput live-edit lifecycle', () => {
  it('passes the workspace image preview to the swatch and open picker', async () => {
    fixture.imageBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const imagePaint = {
      type: 'image' as const,
      imageHash: 'image-hash',
      scaleMode: 'fill' as const,
    };
    const user = userEvent.setup();

    render(
      <ColorInput paint={imagePaint} opacity={1} onPaintChange={vi.fn()} />,
    );

    expect(screen.getByLabelText('Open color').dataset.imagePreviewSrc).toBe(
      'data:image/png;base64,iVBORw==',
    );
    await user.click(screen.getByLabelText('Open color'));
    expect(
      screen.getByTestId('editor-color-picker').dataset.imagePreviewSrc,
    ).toBe('data:image/png;base64,iVBORw==');
  });

  it('opens the editor adapter from the live swatch element with app-shell metrics', async () => {
    const user = userEvent.setup();
    render(<ColorInput paint={paint} opacity={1} onPaintChange={vi.fn()} />);

    await user.click(screen.getByLabelText('Open color'));

    const picker = screen.getByTestId('editor-color-picker');
    expect(picker.dataset.anchorTag).toBe('BUTTON');
    expect(picker.dataset.width).toBe('264');
    expect(picker.dataset.radius).toBe('12');
    expect(picker.dataset.gap).toBe('12');
    expect(picker.dataset.viewportPadding).toBe('12');
    expect(picker.dataset.placement).toBe('inspector-sidecar');
  });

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
    const view = render(
      <ColorInput paint={paint} opacity={1} onPaintChange={vi.fn()} />,
    );
    await user.click(screen.getByLabelText('Open color'));
    await user.click(screen.getByLabelText('Start color gesture'));
    view.unmount();
    expect(gesture.cancel).toHaveBeenCalledTimes(1);
  });

  it('does not cancel picker B when superseded picker A unmounts', async () => {
    const user = userEvent.setup();
    const Inputs = ({ showA }: { showA: boolean }) => (
      <>
        {showA && (
          <ColorInput
            key='a'
            paint={paint}
            opacity={1}
            onPaintChange={vi.fn()}
          />
        )}
        <ColorInput key='b' paint={paint} opacity={1} onPaintChange={vi.fn()} />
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

  it('cancels instead of committing when a color surface loses pointer ownership', async () => {
    const user = userEvent.setup();
    render(<ColorInput paint={paint} opacity={1} onPaintChange={vi.fn()} />);
    await user.click(screen.getByLabelText('Open color'));
    await user.click(screen.getByLabelText('Start color gesture'));
    await user.click(screen.getByLabelText('Cancel color gesture'));

    expect(gesture.cancel).toHaveBeenCalledTimes(1);
    expect(gesture.end).not.toHaveBeenCalled();
  });

  it('previews binding removal and paint inside the same owned gesture', async () => {
    const user = userEvent.setup();
    const target = {
      kind: 'fill' as const,
      fillKey: 'fill-1',
      field: 'paint' as const,
    };
    const source = { source: 'theme.primary' };
    fixture.binding = source;
    fixture.node = {
      components: {
        valueSources: {
          sources: {
            'fill:fill-1:paint': source,
            'transform:width': { source: '100' },
          },
        },
      },
    };
    const onPaintChange = vi.fn();
    render(
      <ColorInput
        paint={paint}
        opacity={1}
        onPaintChange={onPaintChange}
        nodeId='node-1'
        target={target}
      />,
    );

    await user.click(screen.getByLabelText('Open color'));
    await user.click(screen.getByLabelText('Start color gesture'));
    await user.click(screen.getByLabelText('Change color'));
    await user.click(screen.getByLabelText('End color gesture'));

    expect(gesture.write).toHaveBeenCalledWith('Edit color', [
      {
        kind: 'clear-binding',
        target: { kind: 'node', nodeId: 'node-1' },
        binding: target,
      },
    ]);
    expect(onPaintChange).toHaveBeenCalledWith(paint, 0.5);
    expect(gesture.end).toHaveBeenCalledTimes(1);
  });
});

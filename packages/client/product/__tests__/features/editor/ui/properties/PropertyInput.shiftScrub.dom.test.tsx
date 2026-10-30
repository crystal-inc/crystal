import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { PropertyInput } from '@/features/editor/ui/properties/inputs';
import { renderWithDoc } from '../../../../_test-utils';

describe('PropertyInput Shift scrubbing', () => {
  afterEach(cleanup);

  it.each([
    { field: 'width', value: 103, snapped: 110 },
    { field: 'height', value: 73, snapped: 80 },
    { field: 'x', value: -27, snapped: -20 },
    { field: 'y', value: 103, snapped: 110 },
    { field: 'rotation', value: 17, snapped: 30 },
  ] as const)(
    'shares the correct absolute grid across plain and sourceable $field fields',
    async ({ field, value, snapped }) => {
      const { doc } = await renderWithDoc(<div />);
      const node = createNode('rect');
      doc.getPages()[0]!.sceneGraph.addNode(node);
      cleanup();
      const requestPointerLock = HTMLElement.prototype.requestPointerLock;
      HTMLElement.prototype.requestPointerLock = vi.fn();
      try {
        const plain = vi.fn();
        const sourceable = vi.fn();
        render(
          <WorkspaceDocProvider value={doc}>
            {[
              { label: 'Plain', nodeId: undefined, write: plain },
              { label: 'Sourceable', nodeId: node.id, write: sourceable },
            ].map(({ label, nodeId, write }) => (
              <PropertyInput
                key={label}
                label={label}
                nodeId={nodeId}
                target={{ kind: 'transform', field }}
                value={value}
                onChange={write}
                editBinding={{
                  begin: vi.fn(),
                  write,
                  end: vi.fn(),
                  cancel: vi.fn(),
                }}
              />
            ))}
          </WorkspaceDocProvider>,
        );
        const user = userEvent.setup();
        for (const label of ['Plain', 'Sourceable']) {
          const handle = screen.getByText(label);
          await user.pointer({
            target: handle,
            keys: '[MouseLeft>]',
            coords: { clientX: 100 },
          });
          await user.keyboard('[ShiftLeft>]');
          await user.pointer({ target: handle, coords: { clientX: 107 } });
          expect(
            screen.getByRole<HTMLInputElement>('textbox', { name: label })
              .value,
          ).toBe(String(snapped));
          await user.keyboard('[/ShiftLeft]');
          await user.pointer({ target: handle, coords: { clientX: 110 } });
          expect(
            screen.getByRole<HTMLInputElement>('textbox', { name: label })
              .value,
          ).toBe(String(snapped + 3));
          await user.pointer('[/MouseLeft]');
        }
        expect(plain).toHaveBeenLastCalledWith(snapped + 3);
        expect(sourceable).toHaveBeenLastCalledWith(snapped + 3);
      } finally {
        HTMLElement.prototype.requestPointerLock = requestPointerLock;
      }
    },
  );
});

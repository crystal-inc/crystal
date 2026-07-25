import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/features/e2e-fixtures/editorProbe', () => ({
  buildE2EEditorProbeSnapshot: vi.fn(() => ({
    nodeCount: 0,
    nodes: [],
    selectedIds: [],
    editingNodeId: null,
    viewport: { x: 0, y: 0, scale: 1 },
    application: { innerWidth: 1200, innerHeight: 800 },
    stickyTextDefaults: null,
  })),
}));

import { E2EEditorProbe } from '@/features/e2e-fixtures/E2EEditorProbe';

function generation(): number {
  const output = screen.getByRole('status', { name: 'E2E editor probe' });
  return (JSON.parse(output.textContent ?? '') as { generation: number })
    .generation;
}

describe('E2EEditorProbe', () => {
  it('keeps generations monotonic across component remounts', async () => {
    const user = userEvent.setup();
    const firstMount = render(<E2EEditorProbe />);
    const initial = generation();

    await user.click(
      screen.getByRole('button', { name: 'Refresh E2E editor probe' }),
    );
    const refreshed = generation();
    expect(refreshed).toBeGreaterThan(initial);

    firstMount.unmount();
    render(<E2EEditorProbe />);
    const remounted = generation();
    expect(remounted).toBeGreaterThan(refreshed);

    await user.click(
      screen.getByRole('button', { name: 'Refresh E2E editor probe' }),
    );
    expect(generation()).toBeGreaterThan(remounted);
  });
});

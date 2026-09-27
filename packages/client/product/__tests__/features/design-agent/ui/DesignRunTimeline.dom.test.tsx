import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesignRunStepViewV2 } from '@/features/design-agent/runtime/designRunReducer';
import { DesignRunTimeline } from '@/features/design-agent/ui/DesignRunTimeline';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { renderWithDoc } from '../../../_test-utils';

afterEach(() => {
  cleanup();
  setCurrentDoc(null);
});

function step(
  sequence: number,
  label: string,
  overriddenByUser: DesignRunStepViewV2['overriddenByUser'] = [],
): DesignRunStepViewV2 {
  return {
    sequence,
    stepId: `step-${sequence}`,
    tool: 'replace',
    label,
    affectedIds: [],
    createdRootIds: [],
    serverSequence: sequence,
    overriddenByUser,
  };
}

const steps = [
  step(1, 'Insert the hero'),
  step(2, 'Set the title', [{ nodeId: 'title', attr: 'x' }]),
];

describe('DesignRunTimeline', () => {
  it('shows one row per step with what the user has overridden since', async () => {
    await renderWithDoc(
      <DesignRunTimeline steps={steps} onUndoRun={vi.fn()} undoAvailable />,
    );
    const rows = within(
      screen.getByRole('list', { name: 'Run steps' }),
    ).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('Insert the hero');
    expect(rows[0]!.textContent).not.toContain('overridden by you');
    expect(rows[1]!.textContent).toContain('Set the title');
    expect(rows[1]!.textContent).toContain('overridden by you: title.x');
  });

  it('undoes the run on request', async () => {
    const onUndoRun = vi.fn();
    const { user } = await renderWithDoc(
      <DesignRunTimeline steps={steps} onUndoRun={onUndoRun} undoAvailable />,
    );
    await user.click(screen.getByRole('button', { name: 'Undo run' }));
    expect(onUndoRun).toHaveBeenCalledTimes(1);
  });

  it('cannot undo when none of the run is left to undo', async () => {
    await renderWithDoc(
      <DesignRunTimeline
        steps={steps}
        onUndoRun={vi.fn()}
        undoAvailable={false}
      />,
    );
    expect(
      (screen.getByRole('button', { name: 'Undo run' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});

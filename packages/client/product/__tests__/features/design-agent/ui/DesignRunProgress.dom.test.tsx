import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { DesignRunProgress } from '@/features/design-agent/ui/DesignRunProgress';

afterEach(cleanup);

const progress = {
  stage: 'GENERATING' as const,
  message: 'Building design regions',
  workUnits: [
    {
      workUnitId: 'shell',
      label: 'Page structure',
      status: 'COMPLETED' as const,
      scope: 'Design',
      branchId: 'branch',
    },
    {
      workUnitId: 'nav',
      label: 'Navigation',
      status: 'RUNNING' as const,
      scope: 'Navigation',
      branchId: 'branch',
    },
    {
      workUnitId: 'hero',
      label: 'Cinematic hero',
      status: 'RUNNING' as const,
      scope: 'Hero',
      branchId: 'branch',
    },
    {
      workUnitId: 'content',
      label: 'Content rows',
      status: 'QUEUED' as const,
      scope: 'Content',
      branchId: 'branch',
    },
  ],
  completedWorkUnits: 1,
  totalWorkUnits: 4,
  waitingReason: null,
  observedAt: '2026-09-20T20:42:00.000Z',
};

it.each([null, 0])(
  'hides an empty progress disclosure with total %s',
  (totalWorkUnits) => {
    render(
      <DesignRunProgress
        message='Planning the page layout'
        awaitingDraft
        progress={{
          ...progress,
          workUnits: [],
          completedWorkUnits: 0,
          totalWorkUnits,
        }}
        fresh
      />,
    );

    expect(screen.getByRole('status').textContent).toBe(
      'Planning the page layout',
    );
    expect(screen.queryByText('Canvas design')).toBeNull();
    expect(screen.queryByLabelText('Design work progress')).toBeNull();
  },
);

it('shows section authors below their shared structure with the observed active count', () => {
  render(
    <DesignRunProgress
      message={progress.message}
      awaitingDraft={false}
      progress={progress}
      fresh
    />,
  );
  expect(screen.getByText('2 section authors working')).toBeTruthy();
  expect(screen.getByText('Shared structure')).toBeTruthy();
  const authors = screen.getByRole('list', { name: 'Section authors' });
  expect(within(authors).getAllByRole('listitem')).toHaveLength(3);
  expect(within(authors).queryByText('Page structure')).toBeNull();
});

it('retains unfinished section evidence without active indicators after the run stops', () => {
  render(
    <DesignRunProgress
      message='Work stopped · saved layers retained'
      awaitingDraft={false}
      progress={progress}
      fresh
      ended
    />,
  );
  expect(screen.queryByText('2 section authors working')).toBeNull();
  expect(screen.getAllByText('Stopped')).toHaveLength(2);
  expect(screen.getByText('Not started')).toBeTruthy();
  expect(screen.getByText('Done')).toBeTruthy();
  expect(document.querySelector('.animate-spin')).toBeNull();
});

it('does not claim live section concurrency for a stale observation', () => {
  render(
    <DesignRunProgress
      message='Reconnecting to the design…'
      awaitingDraft={false}
      progress={progress}
      fresh={false}
    />,
  );
  expect(screen.queryByText('2 section authors working')).toBeNull();
  expect(screen.getAllByText('Awaiting update')).toHaveLength(3);
  expect(document.querySelector('.animate-spin')).toBeNull();
});

it('collapses the entire progress when design ends and lets the user reopen it', () => {
  const view = render(
    <DesignRunProgress
      message='Designing the page'
      awaitingDraft={false}
      progress={progress}
      fresh
    />,
  );
  const disclosure = screen.getByText('Canvas design').closest('details');
  expect(disclosure?.open).toBe(true);
  view.rerender(
    <DesignRunProgress
      message='Design saved to canvas'
      awaitingDraft={false}
      progress={progress}
      fresh={false}
      ended
    />,
  );
  const completed = screen.getByText('Canvas design').closest('details');
  expect(completed?.open).toBe(false);
  expect(screen.getByText('Design saved to canvas').closest('details')).toBe(
    completed,
  );
  fireEvent.click(screen.getByText('Canvas design'));
  expect(completed?.open).toBe(true);
});


it('shows composition review separately from section authors without increasing their count', () => {
  render(<DesignRunProgress message='Reviewing the complete design' awaitingDraft={false} fresh
    progress={{ ...progress, totalWorkUnits: 5, completedWorkUnits: 4,
      workUnits: [...progress.workUnits.map((unit) => ({ ...unit, status: 'COMPLETED' as const })), {
        workUnitId: 'composition-review', label: 'Composition review', status: 'RUNNING',
        scope: 'Whole page', branchId: 'branch',
      }],
    }} />);
  const authors = screen.getByRole('list', { name: 'Section authors' });
  expect(within(authors).getAllByRole('listitem')).toHaveLength(3);
  expect(within(authors).queryByText('Composition review')).toBeNull();
  expect(screen.queryByText('1 section author working')).toBeNull();
  const review = screen.getByRole('list', { name: 'Final review' });
  expect(within(review).getByText('Composition review')).toBeTruthy();
  expect(within(review).getByText('Working')).toBeTruthy();
});

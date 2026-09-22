import { describe, expect, it } from 'vitest';
import {
  activeDesignRegions,
  designRunActivityMessage,
} from '@/features/design-agent/ui/designRunActivity';
import { createDesignRunViewState } from '@/features/design-agent/runtime/designRunReducer';
import { snapshot } from './_eventFixtures';

function view() {
  const state = createDesignRunViewState(snapshot());
  return {
    ...state,
    activity: {
      ...state.activity,
      fresh: true,
      progress: {
        stage: 'GENERATING' as const,
        message: 'Creating page sections',
        observedAt: '2026-09-18T12:00:00.000Z',
        completedWorkUnits: 1,
        totalWorkUnits: 3,
        waitingReason: null,
        workUnits: [
          {
            workUnitId: 'hero',
            label: 'Hero',
            status: 'RUNNING' as const,
            scope: 'Hero',
            branchId: 'branch',
            targetEntityIds: ['hero-frame'],
          },
          {
            workUnitId: 'footer',
            label: 'Footer',
            status: 'WAITING' as const,
            scope: 'Footer',
            branchId: 'branch',
            targetEntityIds: ['footer-frame'],
          },
          {
            workUnitId: 'nav',
            label: 'Navigation',
            status: 'COMPLETED' as const,
            scope: 'Navigation',
            branchId: 'branch',
            targetEntityIds: ['nav-frame'],
          },
        ],
      },
    },
  };
}

describe('design run activity presentation', () => {
  it('shows both real concurrent region names and removes only the completed one', () => {
    const state = view();
    state.activity.progress.workUnits[1]!.status = 'RUNNING';
    const bounds = {
      'hero-frame': { x: 0, y: 0, width: 400, height: 200 },
      'footer-frame': { x: 0, y: 200, width: 400, height: 100 },
    };
    expect(
      activeDesignRegions(state, bounds).map((region) => region.label),
    ).toEqual(['Hero', 'Footer']);
    state.activity.progress.workUnits[0]!.status = 'COMPLETED';
    expect(
      activeDesignRegions(state, bounds).map((region) => region.label),
    ).toEqual(['Footer']);
  });
  it('locates independent workers only in their actual projected regions', () => {
    const hero = { x: 10, y: 20, width: 400, height: 200 };
    expect(activeDesignRegions(view(), { 'hero-frame': hero })).toEqual([
      { workUnitId: 'hero', label: 'Hero', bounds: hero },
    ]);
  });
  it('does not animate old observations or fabricate progress when the connection is stale', () => {
    const stale = view();
    stale.activity.fresh = false;
    expect(
      activeDesignRegions(stale, {
        'hero-frame': { x: 0, y: 0, width: 10, height: 10 },
      }),
    ).toEqual([]);
    expect(designRunActivityMessage(stale, true)).toBe(
      'Reconnecting to the design…',
    );
  });
  it('uses truthful execution commentary without treating checkpoint count as percent complete', () => {
    expect(designRunActivityMessage(view(), false)).toBe(
      'Creating page sections',
    );
  });
});

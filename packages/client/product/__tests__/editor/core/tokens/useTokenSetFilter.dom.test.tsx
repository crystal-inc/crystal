import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import { useTokenSetFilter } from '@/features/editor/core/tokens';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { renderWithDoc } from '../../../_test-utils';

function Probe() {
  const { filterSetId, lastUsedSetId } = useTokenSetFilter();
  return <output>{JSON.stringify({ filterSetId, lastUsedSetId })}</output>;
}

afterEach(() => {
  cleanup();
  useActiveTokenSetStore.setState(useActiveTokenSetStore.getInitialState());
});

describe('useTokenSetFilter', () => {
  it('reports the narrowed Set and the last-used Set while they exist', async () => {
    await renderWithDoc(<Probe />, {
      setup: (doc) => {
        doc.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
      },
    });
    act(() => {
      useActiveTokenSetStore.getState().filter('core');
      useActiveTokenSetStore.getState().pick('core');
    });
    expect(JSON.parse(screen.getByRole('status').textContent!)).toEqual({
      filterSetId: 'core',
      lastUsedSetId: 'core',
    });
  });

  it('falls back to every Set when the filtered Set is deleted', async () => {
    const { doc } = await renderWithDoc(<Probe />, {
      setup: (workspace) => {
        workspace.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
      },
    });
    act(() => {
      useActiveTokenSetStore.getState().filter('core');
      useActiveTokenSetStore.getState().pick('core');
    });
    await act(async () => {
      doc.tokenStore.removeSet('core');
    });
    expect(JSON.parse(screen.getByRole('status').textContent!)).toEqual({
      filterSetId: null,
      lastUsedSetId: null,
    });
  });

  it('falls back from a disabled Set without changing the stored authoring pick', async () => {
    const { doc } = await renderWithDoc(<Probe />, {
      setup: (workspace) => {
        workspace.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
        useActiveTokenSetStore.getState().filter('core');
        useActiveTokenSetStore.getState().pick('core');
      },
    });
    await act(async () => {
      doc.tokenStore.setTokenSetStatus('core', 'disabled');
    });
    expect(JSON.parse(screen.getByRole('status').textContent!)).toEqual({
      filterSetId: null,
      lastUsedSetId: 'core',
    });
    expect(useActiveTokenSetStore.getState().filterSetId).toBe('core');
  });
});

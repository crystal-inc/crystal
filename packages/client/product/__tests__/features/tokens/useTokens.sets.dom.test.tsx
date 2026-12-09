import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Profiler, useState } from 'react';

import {
  useTokenAtPath,
  useTokenById,
  useTokenThemeGroups,
  useTokenThemes,
  useTokenSets,
} from '@/features/editor/core/tokens';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet, setTestToken } from '../../_tokenTestUtils';

function Harness({
  onRead,
}: {
  onRead: (sets: ReturnType<typeof useTokenSets>) => void;
}) {
  const sets = useTokenSets();
  return <button onClick={() => onRead(sets)}>read sets</button>;
}

function SelectorHarness() {
  const atPath = useTokenAtPath('set', null);
  const byId = useTokenById(null);
  const modes = useTokenThemes();
  const collections = useTokenThemeGroups();
  const [modesMutation, setModesMutation] = useState('not-run');
  const [collectionsMutation, setCollectionsMutation] = useState('not-run');
  return (
    <>
      <div data-testid='at-path-frozen'>{String(Object.isFrozen(atPath))}</div>
      <div data-testid='by-id-frozen'>{String(Object.isFrozen(byId))}</div>
      <button
        onClick={() => {
          try {
            (modes as Map<string, unknown>).clear();
            setModesMutation('succeeded');
          } catch {
            setModesMutation('threw');
          }
        }}
      >
        mutate modes
      </button>
      <div data-testid='modes-mutation'>{modesMutation}</div>
      <button
        onClick={() => {
          try {
            (collections as Map<string, unknown>).clear();
            setCollectionsMutation('succeeded');
          } catch {
            setCollectionsMutation('threw');
          }
        }}
      >
        mutate collections
      </button>
      <div data-testid='collections-mutation'>{collectionsMutation}</div>
    </>
  );
}

describe('useTokenSets', () => {
  afterEach(cleanup);

  it('keeps snapshots stable for unrelated updates and publishes token edits', async () => {
    let latestSets: ReturnType<typeof useTokenSets> | undefined;
    let commits = 0;
    const { doc } = await renderWithDoc(
      <Profiler id='sets' onRender={() => commits++}>
        <Harness onRead={(sets) => (latestSets = sets)} />
      </Profiler>,
      {
        setup: (workspace) => {
          addTestSet(workspace.tokenStore, {
            id: 'set',
            name: 'Set',
            tokens: {},
          });
        },
      },
    );
    fireEvent.click(screen.getByRole('button', { name: 'read sets' }));
    const firstSets = latestSets;
    const initialCommitCount = commits;

    act(() => doc.tokenStore.setBaseFontSize(17));

    await waitFor(() => {
      expect(commits).toBeGreaterThan(initialCommitCount);
    });
    fireEvent.click(screen.getByRole('button', { name: 'read sets' }));
    expect(latestSets).toBe(firstSets);

    const beforeTokenCommitCount = commits;
    act(() => {
      setTestToken(doc.tokenStore, 'set', 'spacing.base', {
        type: 'number',
        name: 'spacing.base',
        value: { type: 'number', source: '8' },
      });
    });
    await waitFor(() => {
      expect(commits).toBeGreaterThan(beforeTokenCommitCount);
    });
    fireEvent.click(screen.getByRole('button', { name: 'read sets' }));
    expect(latestSets).not.toBe(firstSets);
    expect(latestSets?.get('set')?.tokens.size).toBe(1);
  });

  it('returns frozen selector fallbacks and runtime-readonly entity maps', async () => {
    await renderWithDoc(<SelectorHarness />, {
      setup: (workspace) => {
        workspace.tokenStore.addTokenThemeGroup({
          id: 'collection',
          name: 'Collection',
          themeIds: ['mode'],
        });
        workspace.tokenStore.addTokenTheme({
          id: 'mode',
          name: 'Mode',
          groupId: 'collection',
          sets: [],
        });
      },
    });
    expect(screen.getByTestId('at-path-frozen').textContent).toBe('true');
    expect(screen.getByTestId('by-id-frozen').textContent).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'mutate modes' }));
    fireEvent.click(screen.getByRole('button', { name: 'mutate collections' }));
    expect(screen.getByTestId('modes-mutation').textContent).toBe('threw');
    expect(screen.getByTestId('collections-mutation').textContent).toBe(
      'threw',
    );
  });
});
